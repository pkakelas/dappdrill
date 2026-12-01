/**
 * The phones in DAPPDRILL_PHONES (`adb://phone-1:5037,adb://phone-2:5037`), one test at a time each. A test that
 * finds none free waits for one. The worker is one process, so the pool is in memory.
 */
import { Phone } from "./adb.js";

let phones: Phone[] | undefined;
const free: Phone[] = [];
const waiting: ((phone: Phone) => void)[] = [];

function all(): Phone[] {
  if (!phones) {
    phones = (process.env.DAPPDRILL_PHONES ?? "")
      .split(",")
      .filter((s) => s.trim())
      .map(Phone.parse);
    free.push(...phones);
  }
  return phones;
}

export const phoneCount = () => all().length;
export const hasPhones = () => phoneCount() > 0;

/** A phone of this test's own, once one is free. */
export function takePhone(signal?: AbortSignal): Promise<Phone> {
  if (!hasPhones()) return Promise.reject(new Error("No phone is set up: DAPPDRILL_PHONES names none."));
  const phone = free.shift();
  if (phone) return Promise.resolve(phone);
  return new Promise((resolve, reject) => {
    const take = (p: Phone) => resolve(p);
    waiting.push(take);
    signal?.addEventListener("abort", () => {
      const i = waiting.indexOf(take);
      if (i >= 0) waiting.splice(i, 1);
      reject(new Error("stopped"));
    });
  });
}

export function giveBack(phone: Phone): void {
  const next = waiting.shift();
  if (next) next(phone);
  else free.push(phone);
}
