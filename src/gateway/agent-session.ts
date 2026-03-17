export interface RpcEvent {
  id?: number;
  type: string;
  [key: string]: unknown;
}

export interface PromptResult {
  events: RpcEvent[];
  text: string;
}

export interface AgentSession {
  readonly alive: boolean;
  promptAndWait(
    message: string,
    images?: string[],
    idleTimeout?: number,
  ): Promise<PromptResult>;
  stop(): void;
  onExit(listener: (code: number, signal: string) => void): void;
}
