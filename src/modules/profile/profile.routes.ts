import { Router } from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { get, run } from "../../infra/db";
import type { StoreRow } from "../../middleware";
import type { Deps } from "../../shared/deps";
import { AppError } from "../../shared/errors";
import { audit, send } from "../../shared/mutation";
import { iso, toSec } from "../../shared/time";
import { parse, phone, text } from "../../shared/validate";

export const storeOut = (s: StoreRow) => ({
  id: s.id,
  nama_pemilik: s.nama_pemilik,
  no_hp: s.no_hp,
  nama_toko: s.nama_toko,
  alamat: s.alamat,
  timezone: s.timezone,
  version: s.version,
  data_revision: s.data_revision,
  created_at: iso(s.created_at),
  updated_at: iso(s.updated_at),
});

const storeBody = z.strictObject({
  nama_pemilik: text(1, 100),
  no_hp: phone,
  nama_toko: text(1, 100),
  alamat: text(1, 500),
  version: z.number().int().min(1).optional(),
});

const loadStore = (deps: Deps, userId: string) => get<StoreRow>(deps.db, "SELECT * FROM stores WHERE user_id=?", userId);

export function profileRouter(deps: Deps): Router {
  const r = Router();

  r.get("/me", (req, res) => {
    const store = loadStore(deps, req.appUser!.id);
    send(req, res, 200, {
      user: {
        id: req.appUser!.id,
        auth_user_id: req.authUser!.id,
        email: req.authUser!.email,
        name: req.authUser!.name,
      },
      store: store ? storeOut(store) : null,
      needs_onboarding: !store,
    });
  });

  r.get("/stores/me", (req, res) => {
    const store = loadStore(deps, req.appUser!.id);
    if (!store) throw new AppError(404, "STORE_NOT_FOUND", "Toko belum dibuat.");
    send(req, res, 200, storeOut(store));
  });

  r.put("/stores/me", (req, res) => {
    const body = parse(storeBody, req.body);
    const userId = req.appUser!.id;
    const now = toSec(deps.now());

    const result = deps.db
      .transaction(() => {
        const existing = loadStore(deps, userId);
        if (!existing) {
          if (body.version !== undefined) throw new AppError(404, "STORE_NOT_FOUND", "Toko belum dibuat.");
          const id = randomUUID();
          try {
            run(
              deps.db,
              "INSERT INTO stores (id, user_id, nama_pemilik, no_hp, nama_toko, alamat, timezone, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
              id,
              userId,
              body.nama_pemilik,
              body.no_hp,
              body.nama_toko,
              body.alamat,
              deps.config.STORE_TIMEZONE,
              now,
              now,
            );
          } catch (e) {
            if (String((e as Error).message).includes("UNIQUE"))
              throw new AppError(409, "VERSION_CONFLICT", "Toko sudah ada. Baca ulang data toko.");
            throw e;
          }
          audit(deps, { storeId: id, actor: userId, action: "store.create", resourceId: id, requestId: req.requestId });
          return { status: 201, store: loadStore(deps, userId)! };
        }
        if (body.version === undefined)
          throw new AppError(409, "VERSION_CONFLICT", "Toko sudah ada. Sertakan version terbaru untuk memperbarui.");
        const changes = run(
          deps.db,
          "UPDATE stores SET nama_pemilik=?, no_hp=?, nama_toko=?, alamat=?, version=version+1, data_revision=data_revision+1, updated_at=? WHERE id=? AND version=?",
          body.nama_pemilik,
          body.no_hp,
          body.nama_toko,
          body.alamat,
          now,
          existing.id,
          body.version,
        );
        if (changes !== 1) throw new AppError(409, "VERSION_CONFLICT", "Data toko sudah berubah. Baca ulang.");
        audit(deps, { storeId: existing.id, actor: userId, action: "store.update", resourceId: existing.id, requestId: req.requestId });
        return { status: 200, store: loadStore(deps, userId)! };
      })
      .immediate();

    send(req, res, result.status, storeOut(result.store));
  });

  return r;
}
