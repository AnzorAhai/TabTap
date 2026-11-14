import type { GuestProfile } from "@tabtap/shared";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "./api";

// The guest's saved payer details. They live on the server; this browser only holds the
// token that says which profile is its own (see api.ts).

interface GuestProfileState {
  /** True once the server has said it offers profiles; until then nothing about them is shown. */
  enabled: boolean;
  profile: GuestProfile | null;
  /** `consent` is what the guest ticked; the server insists on it the first time. */
  save: (profile: GuestProfile, consent: boolean) => Promise<void>;
  remove: () => Promise<void>;
}

const GuestProfileContext = createContext<GuestProfileState | null>(null);

export function GuestProfileProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ enabled: boolean; profile: GuestProfile | null }>({
    enabled: false,
    profile: null,
  });
  // A save or delete made while the first answer is still on its way must not be undone by it.
  const changed = useRef(false);

  useEffect(() => {
    let cancelled = false;
    api
      .guestMe()
      .then((me) => {
        if (!cancelled && !changed.current) setState(me);
      })
      // Offline or an older server: the app simply works without profiles.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const save = useCallback(async (profile: GuestProfile, consent: boolean) => {
    const saved = await api.saveGuestProfile({ ...profile, consent });
    changed.current = true;
    setState({ enabled: true, profile: saved.profile });
  }, []);

  const remove = useCallback(async () => {
    await api.deleteGuestProfile();
    changed.current = true;
    setState({ enabled: true, profile: null });
  }, []);

  const value = useMemo(() => ({ ...state, save, remove }), [state, save, remove]);
  return <GuestProfileContext.Provider value={value}>{children}</GuestProfileContext.Provider>;
}

export function useGuestProfile(): GuestProfileState {
  const value = useContext(GuestProfileContext);
  if (!value) throw new Error("useGuestProfile must be used inside GuestProfileProvider");
  return value;
}

// What the guest typed while paying, so the profile form doesn't ask for it again a
// minute later. Kept in memory only, for this visit.
let typedWhilePaying: Partial<GuestProfile> = {};

export function notePayerDetails(details: { phone?: string; bank?: string; name?: string }): void {
  const [firstName, ...rest] = (details.name ?? "").trim().split(/\s+/);
  typedWhilePaying = {
    ...typedWhilePaying,
    ...(details.phone ? { phone: details.phone } : {}),
    ...(details.bank ? { bank: details.bank } : {}),
    ...(firstName ? { firstName, lastName: rest.join(" ") } : {}),
  };
}

export function payerDetailsTyped(): Partial<GuestProfile> {
  return typedWhilePaying;
}

/** "•••••678": enough to recognize your own, not enough for someone looking over your shoulder. */
export function maskAllButLast(value: string, keep: number): string {
  const total = [...value].filter((c) => /[A-Za-z0-9]/.test(c)).length;
  let seen = 0;
  return [...value].map((c) => (/[A-Za-z0-9]/.test(c) && ++seen <= total - keep ? "•" : c)).join("");
}
