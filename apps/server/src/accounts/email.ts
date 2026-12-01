/** The emails people get, through Cloudflare Email Sending. Off without the EMAIL binding and EMAIL_FROM. */

import type { Person } from "./people.js";

/** The one call of the send_email binding used here. */
export interface EmailBinding {
  send(message: { from: { email: string; name: string }; to: string; subject: string; text: string }): Promise<unknown>;
}

const SENDER_NAME = "Omni Toolkit";

/** Told once, when an admin lets them in. */
export function approvedEmail(person: Person, siteUrl: string): { subject: string; text: string } {
  return {
    subject: "You're in: Omni Toolkit",
    text: `Hi${person.name ? ` ${person.name}` : ""},\n\nYour account is approved, with a budget of $${person.capUsd.toFixed(2)} a day.\n\nConnect Claude or ChatGPT with this address, and sign in when it asks:\n${siteUrl}/mcp\n\nYour keys and usage are at ${siteUrl}\n`,
  };
}

export async function sendEmail(binding: EmailBinding, from: string, to: string, message: { subject: string; text: string }): Promise<void> {
  await binding.send({ from: { email: from, name: SENDER_NAME }, to, ...message });
}
