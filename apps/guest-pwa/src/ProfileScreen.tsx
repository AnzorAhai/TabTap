import {
  GUEST_BANK_MAX_LENGTH,
  GUEST_DOCUMENT_TYPES,
  GUEST_NAME_MAX_LENGTH,
  type GuestDocumentType,
  type GuestProfile,
} from "@tabtap/shared";
import { useState, type FormEvent } from "react";
import { errorText, useI18n } from "./i18n";
import { maskAllButLast, payerDetailsTyped, useGuestProfile } from "./profile";
import { BackButton, TopBar } from "./ui";

/** The guest's saved payer details: save them, look at them, change them, delete them. */
export function ProfileScreen({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const guest = useGuestProfile();
  const { profile } = guest;
  const [editing, setEditing] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const save = (details: GuestProfile, consent: boolean) =>
    run(async () => {
      await guest.save(details, consent);
      setEditing(false);
      setJustSaved(true);
      window.scrollTo(0, 0);
    });

  const remove = () =>
    run(async () => {
      await guest.remove();
      onClose();
    });

  return (
    <div className="app">
      <TopBar />
      <main>
        <BackButton onClick={onClose} />
        <h1>{t.profileTitle}</h1>
        <p className="muted">{t.profileIntro}</p>
        {error !== null && (
          <div className="banner banner-bad" role="alert">
            {errorText(error, t)}
          </div>
        )}
        {!profile || editing ? (
          <section>
            <ProfileForm
              initial={profile ?? payerDetailsTyped()}
              isNew={!profile}
              busy={busy}
              onSubmit={(details, consent) => void save(details, consent)}
            />
          </section>
        ) : (
          <>
            {justSaved && (
              <div className="banner banner-ok" role="status">
                {t.profileSaved}
              </div>
            )}
            <section>
              <dl className="rows profile-rows">
                <div>
                  <dt>{t.profileName}</dt>
                  <dd>
                    {profile.firstName} {profile.lastName}
                  </dd>
                </div>
                <div>
                  <dt>{t.profileDocument}</dt>
                  <dd>
                    {profile.documentType}-{maskAllButLast(profile.documentNumber, 3)}
                  </dd>
                </div>
                <div>
                  <dt>{t.profilePhone}</dt>
                  <dd>{maskAllButLast(profile.phone, 4)}</dd>
                </div>
                {profile.bank && (
                  <div>
                    <dt>{t.profileBank}</dt>
                    <dd>{profile.bank}</dd>
                  </div>
                )}
              </dl>
            </section>
            {confirmingDelete ? (
              <div className="after-actions">
                <p className="banner banner-warn" role="alert">
                  {t.profileDeleteConfirm}
                </p>
                <button type="button" className="secondary danger" disabled={busy} onClick={() => void remove()}>
                  {t.profileDeleteYes}
                </button>
                <button type="button" className="secondary" disabled={busy} onClick={() => setConfirmingDelete(false)}>
                  {t.cancel}
                </button>
              </div>
            ) : (
              <div className="after-actions">
                <button type="button" className="primary" onClick={onClose}>
                  {t.done}
                </button>
                <button type="button" className="secondary" onClick={() => setEditing(true)}>
                  {t.profileEdit}
                </button>
                <button type="button" className="link danger" onClick={() => setConfirmingDelete(true)}>
                  {t.profileDelete}
                </button>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function ProfileForm({
  initial,
  isNew,
  busy,
  onSubmit,
}: {
  initial: Partial<GuestProfile>;
  isNew: boolean;
  busy: boolean;
  onSubmit: (details: GuestProfile, consent: boolean) => void;
}) {
  const { t } = useI18n();
  const [firstName, setFirstName] = useState(initial.firstName ?? "");
  const [lastName, setLastName] = useState(initial.lastName ?? "");
  const [documentType, setDocumentType] = useState<GuestDocumentType>(initial.documentType ?? "V");
  const [documentNumber, setDocumentNumber] = useState(initial.documentNumber ?? "");
  const [phone, setPhone] = useState(initial.phone ?? "");
  const [bank, setBank] = useState(initial.bank ?? "");
  const [consent, setConsent] = useState(false);

  function submit(e: FormEvent) {
    e.preventDefault();
    onSubmit({ firstName, lastName, documentType, documentNumber, phone, bank: bank.trim() || undefined }, consent);
  }

  return (
    <form className="proof-form profile-form" onSubmit={submit}>
      <label>
        {t.profileFirstName}
        <input
          required
          maxLength={GUEST_NAME_MAX_LENGTH}
          autoComplete="given-name"
          value={firstName}
          onChange={(e) => setFirstName(e.target.value)}
        />
      </label>
      <label>
        {t.profileLastName}
        <input
          required
          maxLength={GUEST_NAME_MAX_LENGTH}
          autoComplete="family-name"
          value={lastName}
          onChange={(e) => setLastName(e.target.value)}
        />
      </label>
      <div className="field">
        <span>{t.profileDocumentNumber}</span>
        <div className="document">
          <select
            aria-label={t.profileDocumentType}
            value={documentType}
            onChange={(e) => setDocumentType(e.target.value as GuestDocumentType)}
          >
            {GUEST_DOCUMENT_TYPES.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
          <input
            required
            aria-label={t.profileDocumentNumber}
            pattern="[A-Za-z0-9]{5,12}"
            title={t.profileDocumentHint}
            maxLength={12}
            autoComplete="off"
            inputMode={documentType === "P" ? "text" : "numeric"}
            value={documentNumber}
            onChange={(e) => setDocumentNumber(e.target.value.trim())}
          />
        </div>
      </div>
      <label>
        {t.profilePhone}
        <input
          required
          type="tel"
          pattern="[0-9+\-\s()]{7,20}"
          title={t.profilePhoneHint}
          autoComplete="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
      </label>
      <label>
        <span>
          {t.profileBank} <small>({t.optional})</small>
        </span>
        <input maxLength={GUEST_BANK_MAX_LENGTH} value={bank} onChange={(e) => setBank(e.target.value)} />
      </label>
      {isNew && (
        <label className="consent">
          <input type="checkbox" required checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>{t.profileConsent}</span>
        </label>
      )}
      <button type="submit" className="primary" disabled={busy}>
        {t.save}
      </button>
    </form>
  );
}
