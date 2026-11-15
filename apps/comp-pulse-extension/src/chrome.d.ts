/**
 * Minimal ambient declarations for the extension APIs this project uses, so the
 * app builds without pulling in @types/chrome as a dependency.
 */
declare namespace chrome {
  namespace runtime {
    interface MessageSender {
      readonly tab?: { readonly id?: number; readonly url?: string };
      readonly url?: string;
    }

    type MessageListener = (
      message: unknown,
      sender: MessageSender,
      sendResponse: (response: unknown) => void,
    ) => boolean | void;

    const onMessage: {
      addListener(listener: MessageListener): void;
    };

    function sendMessage(message: unknown): Promise<unknown>;
  }
}
