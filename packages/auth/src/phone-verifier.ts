import type { Locale } from "@reroof/i18n";

/**
 * Sends and checks text sign-in codes. Production uses a texting provider (Twilio Verify),
 * which is not set up yet: until it is approved, sign-in by text is switched off and
 * crews see a plain message telling them to ask the office.
 */
export type PhoneVerifier = {
  readonly enabled: boolean;
  sendCode(phone: string, message: { locale: Locale; company: string }): Promise<void>;
  checkCode(phone: string, code: string): Promise<boolean>;
};

/** The production default while no texting provider is approved. */
export const textingNotSetUp: PhoneVerifier = {
  enabled: false,
  async sendCode() {
    throw new Error("Text sign-in is not set up.");
  },
  async checkCode() {
    return false;
  },
};
