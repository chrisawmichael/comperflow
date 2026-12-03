/**
 * Toolbar popup. Writes two settings to chrome.storage.local; every content
 * script watches them and mounts or removes its panel without a page reload.
 */
(() => {
  const ENABLED_KEY = 'cpEnabled';
  const DISABLED_SITES_KEY = 'cpDisabledSites';
  const all = document.getElementById('enabled') as HTMLInputElement;
  const site = document.getElementById('site') as HTMLInputElement;
  const siteRow = document.getElementById('siteRow') as HTMLLabelElement;
  const siteLabel = document.getElementById('siteLabel') as HTMLSpanElement;
  const state = document.getElementById('state') as HTMLParagraphElement;

  let hostname: string | null = null;
  let disabledSites: string[] = [];

  function render(): void {
    site.disabled = !all.checked;
    state.className = all.checked && (!hostname || site.checked) ? 'on' : '';
    if (!all.checked) {
      state.textContent = 'Disabled everywhere.';
    } else if (hostname && !site.checked) {
      state.textContent = `Disabled on ${hostname}.`;
    } else {
      state.textContent = 'Enabled.';
    }
  }

  async function load(): Promise<void> {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    try {
      const url = new URL(tab?.url ?? '');
      hostname = url.protocol === 'http:' || url.protocol === 'https:' ? url.hostname : null;
    } catch {
      hostname = null;
    }
    const stored = await chrome.storage.local.get([ENABLED_KEY, DISABLED_SITES_KEY]);
    all.checked = stored[ENABLED_KEY] !== false;
    disabledSites = Array.isArray(stored[DISABLED_SITES_KEY])
      ? (stored[DISABLED_SITES_KEY] as unknown[]).filter((v): v is string => typeof v === 'string')
      : [];
    if (hostname) {
      siteRow.hidden = false;
      siteLabel.textContent = `Show panel on ${hostname}`;
      site.checked = !disabledSites.includes(hostname);
    }
    render();
  }

  all.addEventListener('change', () => {
    render();
    void chrome.storage.local.set({ [ENABLED_KEY]: all.checked });
  });

  site.addEventListener('change', () => {
    if (!hostname) {
      return;
    }
    disabledSites = disabledSites.filter((entry) => entry !== hostname);
    if (!site.checked) {
      disabledSites.push(hostname);
    }
    render();
    void chrome.storage.local.set({ [DISABLED_SITES_KEY]: disabledSites });
  });

  void load();
})();
