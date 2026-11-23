// Facade type definitions for the QuickJS sandbox environment.
// These describe the API available inside sandbox code.

export interface ToolEntry {
  name: string;
  description: string;
  serverUrl: string;
}

export interface ToolsFacade {
  search(query: string): ToolEntry[];
  list(): ToolEntry[];
  describe(name: string): Record<string, unknown> | null;
  call(name: string, args?: Record<string, unknown>): unknown;
}
