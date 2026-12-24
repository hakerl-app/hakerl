/**
 * A WebSocket for unit tests (D6): it never goes to a network. Tests open it from the server
 * side with open(), send events with receive() and end it with closeBy().
 */
export class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  /** Every socket made since the last reset, newest last. */
  static made: FakeWebSocket[] = [];

  /** The socket opened last; a test fails when there is none. */
  static last(): FakeWebSocket {
    const socket = FakeWebSocket.made.at(-1);
    if (!socket) throw new Error("no WebSocket was opened");
    return socket;
  }

  readonly url: string;
  readyState = FakeWebSocket.CONNECTING;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onopen: (() => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.made.push(this);
  }

  /** The server took the connection on and says hello. */
  open(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.();
    this.receive({ type: "hello" });
  }

  receive(event: unknown): void {
    this.onmessage?.({ data: JSON.stringify(event) } as MessageEvent);
  }

  /** The server closed the connection with this code. */
  closeBy(code: number): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.({ code } as CloseEvent);
  }

  send(): void {
    // Nothing goes to the server over the live connection.
  }

  close(): void {
    this.readyState = FakeWebSocket.CLOSED;
  }
}
