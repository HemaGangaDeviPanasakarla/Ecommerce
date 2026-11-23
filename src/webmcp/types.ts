/**
 * WebMCP (Web Model Context Protocol) Type Definitions
 * Based on the W3C Web Machine Learning Community Group Specification Draft
 */

export interface JSONSchemaProperty {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';
  description?: string;
  enum?: (string | number)[];
  minimum?: number;
  maximum?: number;
  default?: unknown;
  anyOf?: JSONSchemaProperty[];
  oneOf?: JSONSchemaProperty[];
  const?: unknown;
  items?: JSONSchemaProperty;
  additionalProperties?: boolean | JSONSchemaProperty;
}

export interface JSONSchema {
  type: 'object';
  properties: Record<string, JSONSchemaProperty>;
  required?: string[];
  additionalProperties?: boolean | JSONSchemaProperty;
}

export interface WebMCPAnnotations {
  readOnlyHint?: boolean;
  untrustedContentHint?: boolean;
  consequentialHint?: boolean;
  debugging?: boolean;
}

export interface WebMCPToolExecuteOptions {
  signal?: AbortSignal;
}

export interface WebMCPTool {
  name: string;
  title?: string;
  description: string;
  inputSchema: JSONSchema;
  outputSchema?: JSONSchema;
  execute: (input: any, options?: WebMCPToolExecuteOptions) => Promise<any> | any;
  annotations?: WebMCPAnnotations;
  /** Legacy convenience hints still used by the bundled tool implementations. */
  readOnlyHint?: boolean;
  consequentialHint?: boolean;
}

export interface RegisteredTool {
  name: string;
  title?: string | null;
  description: string;
  inputSchema?: JSONSchema;
  outputSchema?: JSONSchema;
  annotations?: WebMCPAnnotations;
}

export interface ModelContextRegisterToolOptions {
  signal?: AbortSignal;
  exposedTo?: string[];
}

export interface ModelContextGetToolOptions {
  fromOrigins?: string[];
}

export interface ModelContextExecuteToolOptions {
  signal?: AbortSignal;
}

export interface ModelContext {
  registerTool: (tool: WebMCPTool, options?: ModelContextRegisterToolOptions) => Promise<void>;
  getTools: (options?: ModelContextGetToolOptions) => Promise<RegisteredTool[]>;
  executeTool: (
    tool: RegisteredTool | string,
    input?: Record<string, any>,
    options?: ModelContextExecuteToolOptions
  ) => Promise<string>;
}

declare global {
  interface Document {
    modelContext?: ModelContext;
  }
  interface Navigator {
    modelContext?: ModelContext;
  }
  interface Window {
    modelContext?: ModelContext;
  }
}
