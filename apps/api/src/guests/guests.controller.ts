import { Body, Controller, Delete, Get, Header, HttpCode, Inject, Put, Req, Res } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import {
  GUEST_BANK_MAX_LENGTH,
  GUEST_DOCUMENT_NUMBER_PATTERN,
  GUEST_DOCUMENT_TYPES,
  GUEST_NAME_MAX_LENGTH,
  GUEST_PHONE_PATTERN,
  type GuestDocumentType,
  type GuestMeView,
  type GuestProfileSavedView,
  type SaveGuestProfileRequest,
} from "@tabtap/shared";
import { Transform } from "class-transformer";
import { IsBoolean, IsIn, IsOptional, IsString, Length, Matches, MaxLength } from "class-validator";
import type { CookieOptions, Request, Response } from "express";
import { APP_CONFIG, AppConfig } from "../config/app-config";
import { GuestsService } from "./guests.service";

const Trimmed = () => Transform(({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value));

export class SaveGuestProfileDto implements SaveGuestProfileRequest {
  @Trimmed()
  @IsString()
  @Length(1, GUEST_NAME_MAX_LENGTH)
  firstName!: string;

  @Trimmed()
  @IsString()
  @Length(1, GUEST_NAME_MAX_LENGTH)
  lastName!: string;

  @IsIn(GUEST_DOCUMENT_TYPES)
  documentType!: GuestDocumentType;

  @Trimmed()
  @Matches(GUEST_DOCUMENT_NUMBER_PATTERN, { message: "documentNumber must be 5-12 letters or digits" })
  documentNumber!: string;

  @Trimmed()
  @Matches(GUEST_PHONE_PATTERN, { message: "phone must be a phone number" })
  phone!: string;

  @IsOptional()
  @IsString()
  @MaxLength(GUEST_BANK_MAX_LENGTH)
  bank?: string;

  @IsOptional()
  @IsBoolean()
  consent?: boolean;
}

/**
 * The same token also travels in a cookie the page's scripts can't read. Browsers keep
 * such a cookie far longer than script-written storage (Safari wipes that after a week
 * without a visit), but only send it when the guest app and the API share a site, i.e.
 * live under one domain.
 */
const COOKIE_NAME = "tabtap_guest";
const COOKIE_PATH = "/guest";
const COOKIE_MAX_AGE_MS = 400 * 24 * 60 * 60 * 1000;

function tokensOf(req: Request): string[] {
  const tokens: string[] = [];
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) tokens.push(header.slice("Bearer ".length).trim());
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === COOKIE_NAME) tokens.push(value.join("="));
  }
  // Tokens are 43 URL-safe characters; anything else can't be one.
  return [...new Set(tokens)].filter((token) => /^[A-Za-z0-9_-]{20,100}$/.test(token));
}

// Creating profiles is the only thing here an anonymous caller can fill the database with.
const WRITE_LIMIT = { default: { limit: 20, ttl: 60_000 } };

@Controller("guest")
export class GuestsController {
  private readonly cookie: CookieOptions;

  constructor(
    private readonly guests: GuestsService,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    this.cookie = { httpOnly: true, secure: config.isProduction, sameSite: "lax", path: COOKIE_PATH };
  }

  @Get("me")
  @Header("Cache-Control", "no-store")
  async me(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<GuestMeView> {
    const { view, token } = await this.guests.me(tokensOf(req));
    if (token) this.remember(res, token);
    return view;
  }

  @Throttle(WRITE_LIMIT)
  @Put("profile")
  @Header("Cache-Control", "no-store")
  async save(
    @Body() dto: SaveGuestProfileDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<GuestProfileSavedView> {
    const saved = await this.guests.save(tokensOf(req), dto, req.headers["user-agent"]);
    if (saved.token) this.remember(res, saved.token);
    return saved;
  }

  @Throttle(WRITE_LIMIT)
  @Delete("profile")
  @HttpCode(204)
  async remove(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.guests.remove(tokensOf(req));
    res.clearCookie(COOKIE_NAME, this.cookie);
  }

  private remember(res: Response, token: string): void {
    res.cookie(COOKIE_NAME, token, { ...this.cookie, maxAge: COOKIE_MAX_AGE_MS });
  }
}
