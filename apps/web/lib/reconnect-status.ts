export type RecoveryPhase = "connecting" | "connected" | "reconnecting" | "recovered" | "failed";

export type RecoveryStatus = {
  phase: RecoveryPhase;
  message: string;
};

export type RecoveryEvent = "connect-start" | "connect-success" | "reconnecting" | "reconnected" | "failed";

export const initialRecoveryStatus = (): RecoveryStatus => ({
  phase: "connecting",
  message: "Подключение к комнате…",
});

export function nextRecoveryStatus(current: RecoveryStatus, event: RecoveryEvent, failureMessage = ""): RecoveryStatus {
  switch (event) {
    case "connect-start":
      return { phase: "connecting", message: "Подключение к комнате…" };
    case "connect-success":
      return { phase: "connected", message: "" };
    case "reconnecting":
      return { phase: "reconnecting", message: "Восстанавливаем соединение…" };
    case "reconnected":
      return { phase: "recovered", message: "Соединение восстановлено." };
    case "failed":
      return { phase: "failed", message: failureMessage || "Не удалось восстановить соединение." };
    default:
      return current;
  }
}

export function recoveryBadge(phase: RecoveryPhase) {
  switch (phase) {
    case "connecting": return "Подключение";
    case "reconnecting": return "Переподключение";
    case "recovered": return "Восстановлено";
    case "failed": return "Нет связи";
    default: return "Онлайн";
  }
}

// Full joins after SDK recovery has been exhausted are deliberately limited to
// transport failures. Never compete with another browser or undo removal/leave.
export function guestAutoRecoveryDelay(reason: string | undefined, random = Math.random, sdkWasRecovering = false): number | undefined {
  if ((reason === undefined || reason === "UNKNOWN_REASON") && sdkWasRecovering) return 2000 + Math.floor(random() * 1500);
  if (!reason || !["STATE_MISMATCH", "SIGNAL_CLOSE", "CONNECTION_TIMEOUT", "MEDIA_FAILURE", "JOIN_FAILURE"].includes(reason)) return undefined;
  return 2000 + Math.floor(random() * 1500);
}
