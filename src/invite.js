// Join-by-invite for Arisan Stellar.
//
// An invite is the group's *public* parameters encoded as base64url JSON,
// carried in the ledger page URL hash so it never hits a server log:
//
//   web/index.html#invite=arisan1.<base64url>
//
// Payload: { v:1, name, escrow, organizer, members[], rotation[],
//            contributionXlm, threshold }
//
// The invite contains NO secret keys and grants no spending power: the pot
// sits in a multisig escrow, and joining means opening the link, seeing the
// rotation/ledger, and paying your round share to the escrow from your own
// wallet with memo `arisan:r<round>:contrib`. Anyone holding the link can
// view the group (the ledger is public on Horizon anyway), so treat it like
// a group-chat invite link, not a password.
import * as StellarSdk from "@stellar/stellar-sdk";
import { validateCharter } from "./musyawarah.js";

export const INVITE_PREFIX = "arisan1.";

function toBase64Url(str) {
  return Buffer.from(str, "utf8").toString("base64url");
}
function fromBase64Url(str) {
  return Buffer.from(str, "base64url").toString("utf8");
}

function isPublicKey(k) {
  return typeof k === "string" && StellarSdk.StrKey.isValidEd25519PublicKey(k);
}

// Validate group params from any source (invite code, pasted link, JSON).
// Throws with a specific reason; returns a normalized group object.
export function validateGroupParams(params) {
  if (!params || typeof params !== "object") throw new Error("invite payload is not an object");
  if (params.v !== 1 && params.v !== 2) throw new Error(`unsupported invite version: ${params.v}`);
  const { name, escrow, organizer, members, rotation, contributionXlm, threshold } = params;
  // v2 carries the written charter (akad); v1 invites decode with defaults.
  const charter = validateCharter(params.charter);

  if (typeof name !== "string" || name.length < 1 || name.length > 64) {
    throw new Error("invite name must be 1-64 characters");
  }
  if (!isPublicKey(escrow)) throw new Error("invite escrow is not a valid Stellar public key");
  if (!isPublicKey(organizer)) throw new Error("invite organizer is not a valid Stellar public key");
  if (!Array.isArray(members) || members.length < 2 || members.length > 20) {
    throw new Error("invite members must be an array of 2-20 public keys");
  }
  if (!members.every(isPublicKey)) throw new Error("invite members contain an invalid public key");
  if (new Set(members).size !== members.length) throw new Error("invite members contain duplicates");
  if (members.includes(escrow) || organizer === escrow) {
    throw new Error("invite escrow must differ from organizer and members");
  }
  if (!Array.isArray(rotation) || rotation.length !== members.length ||
      new Set(rotation).size !== members.length ||
      !rotation.every((k) => members.includes(k))) {
    throw new Error("invite rotation must list every member exactly once");
  }
  if (typeof contributionXlm !== "number" || !Number.isFinite(contributionXlm) ||
      contributionXlm <= 0 || contributionXlm > 1_000_000) {
    throw new Error("invite contributionXlm must be a positive number");
  }
  const signers = members.length + 1; // organizer + members
  if (!Number.isInteger(threshold) || threshold < 1 || threshold > signers) {
    throw new Error(`invite threshold must be an integer in 1..${signers}`);
  }
  return { name, escrow, organizer, members: [...members], rotation: [...rotation],
           contributionXlm, threshold, charter };
}

export function encodeInvite(group) {
  const params = validateGroupParams({ v: 2, ...group });
  return INVITE_PREFIX + toBase64Url(JSON.stringify({ v: 2, ...params }));
}

// Accepts a bare code, a full invite URL, or just the "#invite=..." hash.
export function decodeInvite(input) {
  if (typeof input !== "string" || !input.trim()) throw new Error("empty invite");
  let code = input.trim();
  const hashMatch = /[#?&]invite=([^&\s]+)/.exec(code);
  if (hashMatch) code = decodeURIComponent(hashMatch[1]);
  if (!code.startsWith(INVITE_PREFIX)) {
    throw new Error(`invite code must start with "${INVITE_PREFIX}"`);
  }
  let parsed;
  try {
    parsed = JSON.parse(fromBase64Url(code.slice(INVITE_PREFIX.length)));
  } catch {
    throw new Error("invite code is not valid base64url JSON");
  }
  return validateGroupParams(parsed);
}

export function inviteLink(baseUrl, group) {
  const base = baseUrl.split("#")[0];
  return `${base}#invite=${encodeInvite(group)}`;
}
