import type { SandboxResult } from '../../shared/types.js';
import type { ServerConfig, ToolSchema } from '../../shared/types.js';
import { getAllSchemas, callTool, searchCatalog } from '../mcp-api.js';
import { findServerForTool, findApiKeyForTool } from '../poller.js';
import { state } from '../state.js';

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
    // Asyncified context: tools.call() blocks the program while the request runs
    const { newAsyncContext } = await import('quickjs-emscripten');
    const vm = await newAsyncContext();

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

    const callFn = vm.newAsyncifiedFunction('__callTool', async (nameHandle: any, argsHandle: any) => {
      const name = vm.getString(nameHandle);
      const args = JSON.parse(vm.getString(argsHandle)) as Record<string, unknown>;
      const serverUrl = findServerForTool(name);
      const callStart = performance.now();
      let resultStr: string;
      let responseBytes = 0;
      try {
        const data = await callTool(serverUrl, findApiKeyForTool(name), name, args);
        resultStr = JSON.stringify(data.result || data.error) ?? 'null';
        responseBytes = resultStr.length;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        consoleOutput.push(`Tool call ${name} failed: ${message}`);
        state.sandboxOutput.push(`Tool call ${name} failed: ${message}`);
        resultStr = JSON.stringify({ error: { message } });
      }
      toolCallDetails.push({
        name,
        server: serverUrl,
        latencyMs: Math.round(performance.now() - callStart),
        responseBytes,
      });
      return vm.newString(resultStr);
    });
    vm.setProp(vm.global, '__callTool', callFn);
    callFn.dispose();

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
          return JSON.parse(__callTool(String(name), JSON.stringify(args || {})));
        }
      };

      var files = {
        create: function(name, content, type) {
          __emittedFiles.push({ name: name, content: content, type: type || "text/plain" });
          return { saved: true, name: name };
        }
      };
    `;

    // Define the facade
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

    // Strip `await` keywords — facade functions are synchronous in QuickJS
    const syncCode = code.replace(/\bawait\s+/g, '');
    const userResult = await vm.evalCodeAsync(`(function() { ${syncCode} })()`);
    if (userResult.error) {
      const err = vm.dump(userResult.error);
      userResult.error.dispose();
      vm.dispose();
      return {
        success: false,
        error: `${err?.message || JSON.stringify(err)}`,
        metrics: { executionMs: Math.round(performance.now() - startTime), toolCalls: toolCallDetails.length, toolCallDetails },
      };
    }
    userResult.value.dispose();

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
