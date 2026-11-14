import { Inject, Injectable } from "@nestjs/common";
import { Pool } from "pg";
import { DB_POOL } from "../database/database.module";
import type { Queryable } from "../database/transaction";

export interface GuestDeviceRecord {
  deviceId: string;
  profileId: string;
  /** The profile's details, still encrypted. */
  data: Buffer;
}

/** Browsers not seen for this long are forgotten, and with the last one the profile. */
const DEVICE_IDLE_LIMIT = "2 years";

/**
 * Guest profiles and the browsers linked to them. Always on the API's own connection:
 * the restaurant-scoped role has no access to these tables.
 */
@Injectable()
export class GuestProfilesRepository {
  constructor(@Inject(DB_POOL) private readonly pool: Pool) {}

  async findByDeviceToken(tokenHash: Buffer): Promise<GuestDeviceRecord | null> {
    const { rows } = await this.pool.query(
      `SELECT d.id AS device_id, p.id AS profile_id, p.data
       FROM guest_devices d JOIN guest_profiles p ON p.id = d.profile_id
       WHERE d.token_hash = $1`,
      [tokenHash],
    );
    if (!rows.length) return null;
    return { deviceId: rows[0].device_id, profileId: rows[0].profile_id, data: rows[0].data };
  }

  async createProfile(db: Queryable, data: Buffer): Promise<string> {
    const { rows } = await db.query(`INSERT INTO guest_profiles (data) VALUES ($1) RETURNING id`, [data]);
    return rows[0].id as string;
  }

  async updateProfile(profileId: string, data: Buffer): Promise<void> {
    await this.pool.query(`UPDATE guest_profiles SET data = $2, updated_at = now() WHERE id = $1`, [profileId, data]);
  }

  /** Removes the profile and, with it, every browser linked to it. */
  async deleteProfile(profileId: string): Promise<void> {
    await this.pool.query(`DELETE FROM guest_profiles WHERE id = $1`, [profileId]);
  }

  async addDevice(db: Queryable, profileId: string, tokenHash: Buffer, userAgent?: string): Promise<void> {
    await db.query(`INSERT INTO guest_devices (profile_id, token_hash, user_agent) VALUES ($1, $2, $3)`, [
      profileId,
      tokenHash,
      userAgent?.slice(0, 300) ?? null,
    ]);
  }

  /** Notes that the browser is still in use; at most one write an hour for each. */
  async touchDevice(deviceId: string): Promise<void> {
    await this.pool.query(
      `UPDATE guest_devices SET last_used_at = now() WHERE id = $1 AND last_used_at < now() - interval '1 hour'`,
      [deviceId],
    );
  }

  /**
   * Housekeeping: forgets browsers that haven't come back for a long time, then profiles
   * no browser is linked to any more, which nobody could open or delete.
   */
  async deleteAbandoned(): Promise<number> {
    await this.pool.query(`DELETE FROM guest_devices WHERE last_used_at < now() - interval '${DEVICE_IDLE_LIMIT}'`);
    const { rowCount } = await this.pool.query(
      `DELETE FROM guest_profiles p WHERE NOT EXISTS (SELECT 1 FROM guest_devices d WHERE d.profile_id = p.id)`,
    );
    return rowCount ?? 0;
  }
}
