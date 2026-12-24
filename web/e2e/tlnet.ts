import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Route } from "@playwright/test";
import { TLNET_PATH_PREFIX, TLNET_SNAPSHOT_DATE } from "../worker/constants";

/** TeX Live スナップショットのローカルコピー。無い環境（CI など）ではテストをスキップする */
export const TLNET_DIR =
  process.env.ELISS_E2E_TLNET_DIR ??
  fileURLToPath(new URL(`../../.tlnet-snapshot/${TLNET_SNAPSHOT_DATE}`, import.meta.url));
export const TLNET_URL = `${TLNET_PATH_PREFIX}${TLNET_SNAPSHOT_DATE}/`;

/** スナップショットへの要求をローカルコピーから返す */
export function fulfillTlnet(route: Route) {
  const { pathname } = new URL(route.request().url());
  const file = join(TLNET_DIR, pathname.slice(TLNET_URL.length));
  if (!existsSync(file)) return route.fulfill({ status: 404 });
  return route.fulfill({ body: readFileSync(file) });
}
