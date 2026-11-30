/**
 * Identity signals shared by the main-process verifier and the injected
 * automation runtime.
 *
 * These patterns are not a second fingerprint system: they classify the same
 * send/negative-control labels both sides already use, so a staged selector
 * cannot pass as the right element by matching only a generic tag/role/class
 * while its send label contradicts the fingerprint.
 */
export const SEND_LIKE_PATTERN =
  /\b(send|gönder|gonder|submit|reply|yanıtla|yanitla)\b|send-?message|sendmessage|send_message|composer-?send|send-button|sendbutton|submit_message|message_send|send_/i

export const NON_SEND_CONTROL_PATTERN =
  /(^|\s|-|_)(mikrofon|sesli|dikte|konuş|konus|mic|microphone|dictate|dictation|voice|speak|speech|talk|record|recording|transcribe|transcription|audio|attach|attachment|upload|file|dosya|ekle|camera|kamera|image|photo|görsel|gorsel|add-file)(\s|-|_|$)/i

export function hasSendLikeSignal(values: Array<string | null | undefined>): boolean {
  return values.some((value) => typeof value === 'string' && SEND_LIKE_PATTERN.test(value))
}

export function hasNonSendControlSignal(values: Array<string | null | undefined>): boolean {
  return values.some((value) => typeof value === 'string' && NON_SEND_CONTROL_PATTERN.test(value))
}
