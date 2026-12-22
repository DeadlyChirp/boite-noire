/** The two things an agent cannot predict are the model's answers and the tools' answers. The clock is the third. */

export interface ToolCall {
  id: string;
  name: string;
  /** Raw JSON text, exactly as the model wrote it. */
  arguments: string;
}

export interface Message {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

export interface ToolSpec {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

/** Everything that can change the answer, and nothing else: this object is the cache key. */
export interface ModelRequest {
  model: string;
  messages: Message[];
  tools: ToolSpec[];
  temperature: number;
  seed: number;
  max_tokens: number;
}

export interface Usage {
  input: number;
  output: number;
  neurons?: number;
}

export interface ModelAnswer {
  content: string;
  toolCalls: ToolCall[];
  /** Measured latency when the answer was recorded. */
  ms: number;
  usage?: Usage;
}

export interface ToolAnswer {
  content: string;
  ms: number;
}

/** The boundary between the agent's code and the world. Recording, replaying and forking all happen here. */
export interface Boundary {
  model(request: ModelRequest): Promise<ModelAnswer>;
  tool(call: ToolCall): Promise<ToolAnswer>;
  clock(): Promise<string>;
}

export interface RunEnd {
  /** Name of the final action, or `none` when the agent stopped without one. */
  action: string;
  detail: string;
}

export type Agent<C> = (config: C, world: Boundary) => Promise<RunEnd>;
