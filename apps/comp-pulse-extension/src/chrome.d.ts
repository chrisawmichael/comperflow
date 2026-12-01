/**
 * Minimal ambient declarations for the extension APIs this project uses, so the
 * app builds without pulling in @types/chrome as a dependency.
 */
declare namespace chrome {
  namespace runtime {
    interface MessageSender {
      readonly tab?: { readonly id?: number; readonly url?: string };
      readonly url?: string;
      /** 0 for the top document of a tab. */
      readonly frameId?: number;
    }

    type MessageListener = (
      message: unknown,
      sender: MessageSender,
      sendResponse: (response: unknown) => void,
    ) => boolean | void;

    /** Undefined once the extension has been reloaded and this script is orphaned. */
    const id: string | undefined;
    const onMessage: {
      addListener(listener: MessageListener): void;
    };

    function sendMessage(message: unknown): Promise<unknown>;
  }
  namespace storage {
    interface StorageChange {
      readonly oldValue?: unknown;
      readonly newValue?: unknown;
    }
    interface Area {
      get(keys: string | readonly string[]): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
    }
    const local: Area;
    const onChanged: {
      addListener(
        listener: (changes: Record<string, StorageChange>, areaName: string) => void,
      ): void;
    };
  }
  namespace action {
    /** `text: ''` clears the badge. Promise-based in MV3. */
    function setBadgeText(details: { readonly text: string }): Promise<void>;
  }
  namespace tabs {
    interface Tab {
      readonly id?: number;
      readonly url?: string;
    }
    function query(info: { active: boolean; currentWindow: boolean }): Promise<Tab[]>;
    /** Reaches every frame in the tab when frameId is omitted; only one reply comes back. */
    function sendMessage(tabId: number, message: unknown): Promise<unknown>;
  }
}
