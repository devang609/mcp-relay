import type { SandboxResult } from '../../shared/types.js';
import type { ServerConfig, ToolSchema } from '../../shared/types.js';
import { getAllSchemas, callTool, searchCatalog } from '../mcp-api.js';
import { findServerForTool, findApiKeyForTool } from '../poller.js';
import { state } from '../state.js';

let quickjsLoaded = false;
let getQuickJS: any = null;

async function ensureQuickJS() {
  if (!quickjsLoaded) {
    const mod = await import('quickjs-emscripten');
    getQuickJS = mod.getQuickJS;
    quickjsLoaded = true;
  }
}

export async function executeSandboxProgram(
  code: string,
  servers: ServerConfig[],
): Promise<SandboxResult> {
  const startTime = performance.now();
  const toolCallDetails: SandboxResult['metrics']['toolCallDetails'] = [];
  const consoleOutput: string[] = [];
  const emittedFiles: Array<{ name: string; content: string; type: string }> = [];
  let returnValue: unknown = undefined;

  try {
    await ensureQuickJS();
    const QuickJS = await getQuickJS();
    const vm = QuickJS.newContext();

    // Build tool name -> server lookup
    let allSchemas: ToolSchema[] = [];
    try {
      allSchemas = await getAllSchemas();
    } catch {}
    const toolLookup = new Map<string, ToolSchema>();
    for (const t of allSchemas) {
      toolLookup.set(t.name, t);
    }

    // Inject console.log
    const consoleObj = vm.newObject();
    const logFn = vm.newFunction('log', (...args: any[]) => {
      const parts = args.map(a => {
        const str = vm.getString(a);
        return str;
      });
      const line = parts.join(' ');
      consoleOutput.push(line);
      state.sandboxOutput.push(line);
    });
    vm.setProp(consoleObj, 'log', logFn);
    vm.setProp(vm.global, 'console', consoleObj);
    logFn.dispose();
    consoleObj.dispose();

    // Inject result() function — stores value as JSON string in a global
    const resultFn = vm.newFunction('result', (val: any) => {
      returnValue = vm.dump(val);
    });
    vm.setProp(vm.global, 'result', resultFn);
    resultFn.dispose();

    // Inject tools facade as synchronous stubs that collect calls
    // Since QuickJS doesn't support async natively, we use a different approach:
    // Wrap the user code to collect tool calls, execute them externally, then resume
    const toolCalls: Array<{ type: string; args: unknown[] }> = [];

    // We use a simpler approach: eval the code as a module with async wrapper,
    // replacing tool calls with collected promises resolved after
    // For MVP, run synchronously with pre-fetched data

    // Pre-fetch all tool data for the facade
    const toolList = allSchemas.map(t => ({
      name: t.name,
      description: t.description,
      serverUrl: t.serverUrl,
    }));

    // Inject the tools data and stubs
    const toolsCode = `
      var __toolList = ${JSON.stringify(toolList)};
      var __toolSchemas = ${JSON.stringify(Object.fromEntries(allSchemas.map(t => [t.name, t.inputSchema])))};
      var __pendingCalls = [];
      var __callResults = {};

      var __emittedFiles = [];

      var tools = {
        search: function(query) {
          query = query.toLowerCase();
          return __toolList.filter(function(t) {
            return t.name.toLowerCase().indexOf(query) !== -1 || t.description.toLowerCase().indexOf(query) !== -1;
          });
        },
        list: function() {
          return __toolList;
        },
        describe: function(name) {
          return __toolSchemas[name] || null;
        },
        call: function(name, args) {
          var id = __pendingCalls.length;
          __pendingCalls.push({ name: name, args: args || {} });
          return { __pending: true, id: id };
        }
      };

      var files = {
        create: function(name, content, type) {
          __emittedFiles.push({ name: name, content: content, type: type || "text/plain" });
          return { saved: true, name: name };
        }
      };
    `;

    // Phase 1: Evaluate with stubs to collect tool calls
    const setupResult = vm.evalCode(toolsCode);
    if (setupResult.error) {
      const err = vm.dump(setupResult.error);
      setupResult.error.dispose();
      vm.dispose();
      return {
        success: false,
        error: `Setup error: ${JSON.stringify(err)}`,
        metrics: { executionMs: Math.round(performance.now() - startTime), toolCalls: 0, toolCallDetails: [] },
      };
    }
    setupResult.value.dispose();

    // Strip `await` keywords — facade functions are synchronous stubs in QuickJS
    const syncCode = code.replace(/\bawait\s+/g, '');
    const userResult = vm.evalCode(`(function() { ${syncCode} })()`);
    if (userResult.error) {
      const err = vm.dump(userResult.error);
      userResult.error.dispose();
      vm.dispose();
      return {
        success: false,
        error: `${err?.message || JSON.stringify(err)}`,
        metrics: { executionMs: Math.round(performance.now() - startTime), toolCalls: 0, toolCallDetails: [] },
      };
    }
    userResult.value.dispose();

    // Phase 2: Execute collected tool calls
    const pendingResult = vm.evalCode('JSON.stringify(__pendingCalls)');
    let pendingCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
    if (pendingResult.error) {
      pendingResult.error.dispose();
    } else {
      pendingCalls = JSON.parse(vm.getString(pendingResult.value));
      pendingResult.value.dispose();
    }

    for (let i = 0; i < pendingCalls.length; i++) {
      const pc = pendingCalls[i];
      const callStart = performance.now();
      const serverUrl = findServerForTool(pc.name);
      const apiKey = findApiKeyForTool(pc.name);

      try {
        const data = await callTool(serverUrl, apiKey, pc.name, pc.args);
        const latencyMs = Math.round(performance.now() - callStart);
        const resultStr = JSON.stringify(data.result || data.error);
        toolCallDetails.push({
          name: pc.name,
          server: serverUrl,
          latencyMs,
          responseBytes: resultStr.length,
        });

        // Store result back in VM
        const setCode = `__callResults[${i}] = ${resultStr};`;
        const setResult = vm.evalCode(setCode);
        if (setResult.error) { setResult.error.dispose(); }
        else { setResult.value.dispose(); }
      } catch (err) {
        const latencyMs = Math.round(performance.now() - callStart);
        toolCallDetails.push({
          name: pc.name,
          server: serverUrl,
          latencyMs,
          responseBytes: 0,
        });
        consoleOutput.push(`Tool call ${pc.name} failed: ${err instanceof Error ? err.message : String(err)}`);
        state.sandboxOutput.push(`Tool call ${pc.name} failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // Extract emitted files
    const filesResult = vm.evalCode('JSON.stringify(__emittedFiles)');
    if (filesResult.error) {
      filesResult.error.dispose();
    } else {
      try {
        const parsed = JSON.parse(vm.getString(filesResult.value)) as Array<{ name: string; content: string; type: string }>;
        emittedFiles.push(...parsed);
      } catch {}
      filesResult.value.dispose();
    }

    vm.dispose();

    return {
      success: true,
      value: returnValue,
      emittedFiles: emittedFiles.length > 0 ? emittedFiles : undefined,
      metrics: {
        executionMs: Math.round(performance.now() - startTime),
        toolCalls: toolCallDetails.length,
        toolCallDetails,
      },
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
      metrics: {
        executionMs: Math.round(performance.now() - startTime),
        toolCalls: toolCallDetails.length,
        toolCallDetails,
      },
    };
  }
}
