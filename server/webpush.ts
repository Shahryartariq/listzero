/**
 * Sends a reminder through the browser's push service (Google, Mozilla, Apple, Microsoft), signed
 * with the server's keys. The message is encrypted for that one browser: the push service can't
 * read it.
 */
import { sendNotification } from "web-push";
import type { ServerConfig } from "./env";
import type { PushSender } from "./push";

export function webPushSender(keys: NonNullable<ServerConfig["push"]>): PushSender {
  return async (target, message) => {
    try {
      await sendNotification(
        { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
        JSON.stringify(message),
        {
          vapidDetails: { subject: keys.subject, publicKey: keys.publicKey, privateKey: keys.privateKey },
          // A reminder that can't be delivered within 15 minutes is no use any more.
          TTL: 15 * 60,
          urgency: "high",
        },
      );
      return "sent";
    } catch (caught) {
      const status = (caught as { statusCode?: unknown }).statusCode;
      // The browser unsubscribed, or the address expired.
      if (status === 404 || status === 410) return "gone";
      throw caught;
    }
  };
}
