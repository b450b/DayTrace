import type { BrowserActivityState } from "./activity-tracker.js";
import type { ActiveTabResult } from "./context.js";
import type { ConnectionSnapshot } from "./native-messaging.js";

type Tone = "neutral" | "success" | "warning" | "danger";
interface ConnectionView {
  title: string;
  detail: string;
  tone: Tone;
  icon: "link" | "unlink" | "warning" | "check" | "refresh";
}

export function connectionView(connection?: ConnectionSnapshot, windows = false): ConnectionView {
  if (!connection) return { title: "Проверяем состояние…", detail: "Native Messaging", tone: "neutral", icon: "link" };
  switch (connection.error) {
    case "host-not-found":
      return { title: "Локальный хост не найден", detail: "Проверьте установку компонента DayTrace.", tone: "danger", icon: "unlink" };
    case "host-forbidden":
      return { title: "Нет доступа к хосту", detail: "Проверьте регистрацию и ID расширения.", tone: "danger", icon: "warning" };
    case "host-start-failed":
      return { title: "Хост не запустился", detail: "Проверьте путь и права запуска компонента.", tone: "danger", icon: "warning" };
    case "desktop-unavailable":
      return { title: "Приложение DayTrace недоступно", detail: "Проверьте, что оно запущено.", tone: "danger", icon: "warning" };
    case "incompatible-version":
      return { title: "Несовместимая версия", detail: "Обновите расширение или локальный хост.", tone: "danger", icon: "warning" };
    case "wrong-host-mode":
      return { title: "Подключён хост другого режима", detail: "Проверьте сборку и регистрацию хоста.", tone: "danger", icon: "warning" };
    case "timeout":
      return { title: "Хост не ответил", detail: "Проверьте компонент и переподключитесь.", tone: "danger", icon: "warning" };
    case "communication-error":
      return { title: "Сбой соединения", detail: "Проверьте локальный компонент DayTrace.", tone: "danger", icon: "unlink" };
  }
  switch (connection.state) {
    case "connecting":
      return { title: "Подключение…", detail: "Открываем локальный канал.", tone: "warning", icon: "refresh" };
    case "handshaking":
      if (windows) return { title: "Ожидаем DayTrace…", detail: "Связь установится автоматически после запуска приложения.", tone: "warning", icon: "refresh" };
      return { title: "Проверка соединения…", detail: "Ожидаем ответ локального хоста.", tone: "warning", icon: "refresh" };
    case "synchronizing":
      return { title: "Синхронизация…", detail: "Ожидаем подтверждение снимка.", tone: "warning", icon: "refresh" };
    case "connected":
      return {
        title: connection.hostMode === "development" ? "Тестовый хост подключён" : "DayTrace подключён",
        detail: connection.hostMode === "development"
          ? "Режим разработки · проверка сообщений" : "Связь с приложением установлена",
        tone: "success", icon: "check",
      };
    case "waiting":
      return { title: "Восстановление соединения…", detail: "Запланирована повторная попытка.", tone: "warning", icon: "refresh" };
    case "blocked":
      return { title: "Подключение приостановлено", detail: "Попробуйте переподключиться вручную.", tone: "danger", icon: "warning" };
    case "disabled":
      return { title: "Интеграция отключена", detail: "Наблюдение за вкладкой доступно локально.", tone: "neutral", icon: "unlink" };
    default:
      return { title: "Нет подключения", detail: "Можно переподключиться вручную.", tone: "danger", icon: "unlink" };
  }
}

interface ActivityView {
  title: string;
  detail: string;
  domain: boolean;
  tracking: string;
  tone: Tone;
}

export function activityView(enabled: boolean | undefined, activity?: BrowserActivityState, selected?: ActiveTabResult): ActivityView {
  if (enabled === undefined) {
    return { title: "Получение информации…", detail: "Проверяем состояние Chrome", domain: false, tracking: "Проверяем…", tone: "neutral" };
  }
  if (!enabled) {
    return { title: "Отслеживание приостановлено", detail: "Вкладки не считываются", domain: false, tracking: "Пауза", tone: "warning" };
  }
  if (!selected) {
    return { title: "Получение информации…", detail: "Читаем выбранную вкладку", domain: false, tracking: "Ожидание", tone: "neutral" };
  }
  if (selected.status === "available") {
    const tab = selected.tab;
    const confirmed = activity?.status === "active" && activity.tab.tabId === tab.tabId &&
      activity.tab.windowId === tab.windowId && activity.tab.domain === tab.domain;
    return {
      title: tab.title || (selected.titlePending ? "Загрузка страницы…" : "Страница без заголовка"),
      detail: tab.domain || "Домен недоступен",
      domain: Boolean(tab.domain), tracking: confirmed ? "Активно" : "Ожидание",
      tone: confirmed ? "success" : "neutral",
    };
  }
  if (selected.reason === "api-error") {
    return { title: "Не удалось получить данные вкладки", detail: "Ожидаем обновление Chrome", domain: false, tracking: "Недоступно", tone: "danger" };
  }
  if (selected.reason === "no-focused-window") {
    return { title: "Chrome не в фокусе", detail: "Нет подтверждённой активности", domain: false, tracking: "Ожидание", tone: "neutral" };
  }
  return {
    title: selected.reason === "unsupported-url" ? "Служебная или локальная страница" : "Активная вкладка недоступна",
    detail: "Отслеживание сайта недоступно", domain: false, tracking: "Недоступно", tone: "neutral",
  };
}
