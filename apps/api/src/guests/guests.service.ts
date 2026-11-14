import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import type { GuestMeView, GuestProfile, GuestProfileSavedView, SaveGuestProfileRequest } from "@tabtap/shared";
import { Pool } from "pg";
import { hashSecretToken, newSecretToken } from "../auth/crypto";
import { APP_CONFIG, AppConfig } from "../config/app-config";
import { GuestProfilesRepository } from "../data/guest-profiles.repository";
import { DB_POOL } from "../database/database.module";
import { withTransaction } from "../database/transaction";
import { decryptJson, deriveGuestDataKey, encryptJson } from "./guest-crypto";

interface KnownDevice {
  deviceId: string;
  profileId: string;
  /** The token that matched, so the caller can keep the browser's copy fresh. */
  token: string;
  /** Null if the stored details can't be read any more (the encryption secret changed). */
  profile: GuestProfile | null;
}

const collapseSpaces = (value: string) => value.trim().replace(/\s+/g, " ");

/** What is stored: exactly these fields, tidied up. */
function normalize(input: SaveGuestProfileRequest): GuestProfile {
  const bank = input.bank ? collapseSpaces(input.bank) : "";
  return {
    firstName: collapseSpaces(input.firstName),
    lastName: collapseSpaces(input.lastName),
    documentType: input.documentType,
    documentNumber: input.documentNumber.trim().toUpperCase(),
    phone: collapseSpaces(input.phone),
    ...(bank ? { bank } : {}),
  };
}

/**
 * A guest's saved payer details. There is no sign-in: the browser that saved a profile
 * holds a random token and is recognized by it in every restaurant.
 */
@Injectable()
export class GuestsService {
  private readonly logger = new Logger(GuestsService.name);
  private readonly key?: Buffer;

  constructor(
    @Inject(APP_CONFIG) config: AppConfig,
    @Inject(DB_POOL) private readonly pool: Pool,
    private readonly profiles: GuestProfilesRepository,
  ) {
    this.key = config.guestDataKey ? deriveGuestDataKey(config.guestDataKey) : undefined;
  }

  /** Who this browser is. `token` is set when it was recognized. */
  async me(tokens: string[]): Promise<{ view: GuestMeView; token?: string }> {
    if (!this.key) return { view: { enabled: false, profile: null } };
    const device = await this.findDevice(this.key, tokens);
    if (!device) return { view: { enabled: true, profile: null } };
    await this.profiles.touchDevice(device.deviceId);
    return { view: { enabled: true, profile: device.profile }, token: device.token };
  }

  /** Updates the profile this browser is linked to, or creates one and links the browser. */
  async save(tokens: string[], input: SaveGuestProfileRequest, userAgent?: string): Promise<GuestProfileSavedView> {
    const key = this.requireKey();
    const profile = normalize(input);
    const data = encryptJson(key, profile);

    const device = await this.findDevice(key, tokens);
    if (device) {
      await this.profiles.updateProfile(device.profileId, data);
      return { profile };
    }
    if (input.consent !== true) {
      throw new BadRequestException("consent must be true to save a profile");
    }
    const { token, hash } = newSecretToken();
    await withTransaction(this.pool, async (db) => {
      const profileId = await this.profiles.createProfile(db, data);
      await this.profiles.addDevice(db, profileId, hash, userAgent);
    });
    return { profile, token };
  }

  /** Deletes the profile this browser is linked to, everywhere. Nothing to do if there is none. */
  async remove(tokens: string[]): Promise<void> {
    const device = await this.findDevice(this.requireKey(), tokens);
    if (device) await this.profiles.deleteProfile(device.profileId);
  }

  private requireKey(): Buffer {
    if (!this.key) throw new NotFoundException();
    return this.key;
  }

  private async findDevice(key: Buffer, tokens: string[]): Promise<KnownDevice | null> {
    for (const token of tokens) {
      const record = await this.profiles.findByDeviceToken(hashSecretToken(token));
      if (!record) continue;
      let profile: GuestProfile | null = null;
      try {
        profile = decryptJson<GuestProfile>(key, record.data);
      } catch {
        // Only after GUEST_DATA_KEY changed. The guest can save their details again.
        this.logger.error(`Guest profile ${record.profileId} can't be decrypted with the current GUEST_DATA_KEY`);
      }
      return { deviceId: record.deviceId, profileId: record.profileId, token, profile };
    }
    return null;
  }
}
