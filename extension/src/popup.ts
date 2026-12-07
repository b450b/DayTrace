import { isChromeId, unavailable, type ActiveTabResult } from "./context.js";
import { parsePopupReply, POPUP_CHANNEL, type PopupReply, type PopupRequest, type PopupState } from "./popup-messages.js";
import { activityView, connectionView } from "./popup-view.js";
import { isTheme } from "./user-preferences.js";

const get = <T extends HTMLElement | SVGElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const dashboard = get("dashboard");
const settings = get("settings");
const openSettings = get<HTMLButtonElement>("open-settings");
const openPrivacy = get<HTMLButtonElement>("open-privacy");
const back = get<HTMLButtonElement>("back");
const toggleTracking = get<HTMLButtonElement>("toggle-tracking");
const reconnect = get<HTMLButtonElement>("reconnect");
const diagnostics = get<HTMLInputElement>("diagnostics-toggle");
const themeInputs = [...document.querySelectorAll<HTMLInputElement>('input[name="theme"]')];
const systemDark = matchMedia("(prefers-color-scheme: dark)");
const feedback = get("feedback");
const popupWindowId = chrome.windows.getCurrent().then(window => window.id, () => undefined);
let state: PopupState | undefined;
let selectedTab: ActiveTabResult | undefined;
let readingTab = false;
let port: chrome.runtime.Port | undefined;
let generation = 0;
let pending = false;
let disposed = false;
let error = "";
let returnFocus: HTMLButtonElement = openSettings;

function text(element: HTMLElement, value: string): void {
  if (element.textContent !== value) element.textContent = value;
}

function icon(id: string, name: string): void {
  get<SVGUseElement>(id).setAttribute("href", "icons/ui.svg#" + name);
}

function applyTheme(): void {
  const theme = state?.preferences?.theme;
  if (theme === "dark" || theme === "light") document.documentElement.dataset.theme = theme;
  else if (theme || !document.documentElement.dataset.theme) {
    document.documentElement.dataset.theme = systemDark.matches ? "dark" : "light";
  }
}

function render(): void {
  const preferences = state?.preferences;
  const connection = state?.connection;
  const windows = state?.buildMode === "production";
  const connectedView = connectionView(preferences ? connection : undefined, windows);
  const trackingView = activityView(preferences?.trackingEnabled, state?.activity, selectedTab);
  const connecting = connection?.state === "connecting" || (connection?.state === "handshaking" && !windows) ||
    connection?.state === "synchronizing";
  const version = state?.extensionVersion ? "v" + state.extensionVersion : "";
  const dev = state?.buildMode === "development";

  applyTheme();
  get("connection").dataset.tone = connectedView.tone;
  icon("connection-icon", connectedView.icon);
  text(get("connection-title"), connectedView.title);
  text(get("connection-detail"), connectedView.detail);
  text(get("tab-title"), trackingView.title);
  get("tab-title").title = trackingView.domain ? trackingView.title : "";
  text(get("tab-detail"), trackingView.detail);
  get("tab-detail").dataset.domain = String(trackingView.domain);
  text(get("tracking"), trackingView.tracking);
  get("tracking").dataset.tone = trackingView.tone;

  const paused = preferences?.trackingEnabled === false;
  const retrySave = paused && state?.preferencesError === "pause-not-saved";
  text(get("tracking-action"), retrySave ? "Сохранить паузу" :
    paused ? "Возобновить отслеживание" : "Приостановить отслеживание");
  icon("tracking-icon", paused ? "play" : "pause");
  toggleTracking.disabled = !preferences || pending;
  reconnect.disabled = !preferences || pending || connecting || connection?.state === "disabled";
  reconnect.classList.toggle("spinning", connecting);
  text(get("reconnect-action"), connecting ? "Подключение…" : "Переподключиться");

  text(get("footer-version"), version);
  text(get("about-version"), version || "—");
  text(get("build-mode"), !state ? "—" : dev ? "Разработка" : state.buildMode === "production" ? "Рабочая" : "Локальная");
  get("diagnostics").hidden = !dev;
  diagnostics.checked = state?.diagnosticsEnabled ?? false;
  diagnostics.disabled = pending || !preferences;
  for (const input of themeInputs) {
    input.disabled = pending || !preferences;
    input.checked = input.value === (preferences?.theme ?? "system");
  }
  const note = error || (state?.preferencesError === "read-failed"
    ? "Не удалось прочитать настройки. Отслеживание приостановлено."
    : state?.preferencesError === "pause-not-saved" ? "Пауза действует сейчас. Сохраните её, чтобы она действовала после перезапуска." : "");
  text(feedback, note);
  feedback.hidden = !note;
}

function accept(next: PopupState): void {
  if (state && next.revision < state.revision) return;
  const tabChanged = !state || state.tabRevision !== next.tabRevision ||
    state.preferences?.trackingEnabled !== next.preferences?.trackingEnabled;
  state = next;
  if (error === connectionError) error = "";
  if (tabChanged) {
    selectedTab = undefined;
    void refreshSelectedTab();
  }
  render();
}

const connectionError = "Нет ответа от расширения. Откройте панель заново.";

async function send(command: PopupRequest): Promise<PopupReply> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error("Popup response timeout")), 6_000);
    });
    const reply = parsePopupReply(await Promise.race([chrome.runtime.sendMessage(command), timeout]));
    if (!reply) throw new Error("Invalid popup response");
    return reply;
  } finally {
    clearTimeout(timer);
  }
}

async function refreshSelectedTab(): Promise<void> {
  if (readingTab || !state?.preferences?.trackingEnabled || disposed) return;
  const { tabRevision } = state;
  const issuedIn = generation;
  const stillCurrent = () => !disposed && generation === issuedIn &&
    state?.tabRevision === tabRevision && state.preferences?.trackingEnabled === true;
  readingTab = true;
  try {
    const windowId = await popupWindowId;
    if (!stillCurrent()) return;
    if (!isChromeId(windowId)) throw new Error("Popup window unavailable");
    const reply = await send({ type: "get-tab", windowId });
    if (!stillCurrent()) return;
    if (reply.type !== "tab") throw new Error("Invalid tab response");
    if (reply.tabRevision !== tabRevision) {
      selectedTab = unavailable("tab-changed");
      // The command reply can overtake the snapshot sent on the subscription Port.
      if (reply.tabRevision > tabRevision) {
        const latest = await send({ type: "get-state" });
        if (stillCurrent() && latest.type === "state") accept(latest.state);
      }
      return;
    }
    if (reply.result?.status === "available" && reply.result.tab.windowId !== windowId) {
      throw new Error("Unexpected tab window");
    }
    selectedTab = reply.result ?? unavailable("no-active-tab");
  } catch {
    if (stillCurrent()) selectedTab = unavailable("api-error");
  } finally {
    readingTab = false;
    if (stillCurrent()) render();
    else if (!disposed) void refreshSelectedTab();
  }
}

async function request(command: PopupRequest, button?: HTMLElement): Promise<void> {
  const issuedIn = generation;
  const changesState = command.type !== "get-state";
  if (changesState && pending) return;
  if (changesState) pending = true;
  error = "";
  render();
  try {
    const response = await send(command);
    if (generation !== issuedIn || disposed) return;
    if (response.type === "state") accept(response.state);
    else if (response.type === "error") {
      error = response.code === "save-failed" ? "Не удалось сохранить настройку." : "Не удалось выполнить действие.";
    } else throw new Error("Unexpected popup response");
  } catch {
    if (generation === issuedIn && !disposed) error = connectionError;
  } finally {
    if (generation === issuedIn && !disposed) {
      if (changesState) pending = false;
      render();
      if (button && document.activeElement === document.body) button.focus();
    }
  }
}

function subscribe(): void {
  try {
    const current = chrome.runtime.connect({ name: POPUP_CHANNEL });
    port = current;
    let receivedState = false;
    current.onMessage.addListener((value: unknown) => {
      if (port !== current || disposed) return;
      const response = parsePopupReply(value);
      if (response?.type === "state") {
        receivedState = true;
        accept(response.state);
      } else {
        error = connectionError;
        render();
      }
    });
    current.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (port !== current || disposed) return;
      port = undefined;
      generation++;
      pending = false;
      state = undefined;
      selectedTab = undefined;
      if (receivedState) {
        subscribe();
        void request({ type: "get-state" });
      } else {
        error = connectionError;
        render();
      }
    });
  } catch {
    error = connectionError;
    render();
  }
}

function showSettings(trigger: HTMLButtonElement, privacy = false): void {
  returnFocus = trigger;
  dashboard.hidden = true;
  settings.hidden = false;
  if (privacy) get("privacy-title").focus();
  else back.focus();
}

openSettings.addEventListener("click", () => showSettings(openSettings));
openPrivacy.addEventListener("click", () => showSettings(openPrivacy, true));
back.addEventListener("click", () => {
  settings.hidden = true;
  dashboard.hidden = false;
  returnFocus.focus();
});
toggleTracking.addEventListener("click", () => {
  const enabled = state?.preferences?.trackingEnabled;
  if (enabled === undefined) return;
  const retrySave = !enabled && state?.preferencesError === "pause-not-saved";
  void request({ type: "set-tracking", enabled: retrySave ? false : !enabled }, toggleTracking);
});
reconnect.addEventListener("click", () => void request({ type: "reconnect" }, reconnect));
diagnostics.addEventListener("change", () => void request({ type: "set-diagnostics", enabled: diagnostics.checked }, diagnostics));
for (const input of themeInputs) input.addEventListener("change", () => {
  if (input.checked && isTheme(input.value)) void request({ type: "set-theme", theme: input.value }, input);
});

systemDark.addEventListener("change", applyTheme);
window.addEventListener("pagehide", () => {
  disposed = true;
  systemDark.removeEventListener("change", applyTheme);
  port?.disconnect();
}, { once: true });

render();
subscribe();
void request({ type: "get-state" });
