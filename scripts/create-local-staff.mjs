#!/usr/bin/env node

/**
 * Create or reset a LOCAL-only QMS Staff test account.
 *
 * Usage:
 *   node scripts/create-local-staff.mjs [username] ["Display Name"] [counterIds]
 *
 * Examples:
 *   node scripts/create-local-staff.mjs
 *   node scripts/create-local-staff.mjs test-staff "Local Test Staff" 1
 *   node scripts/create-local-staff.mjs test-staff "Local Test Staff" 1,2
 *
 * The password is entered without terminal echo. It is never written to disk
 * or passed to Wrangler. Only the PBKDF2 hash is placed in a temporary SQL file.
 * This script always uses `--local`; it never targets remote D1.
 */

import { pbkdf2Sync, randomBytes } from "node:crypto";
import { writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import process from "node:process";

const DATABASE_NAME = "qms-personal-db";
const PASSWORD_ITERATIONS = 600_000;
const DEFAULT_USERNAME = "test-staff";
const DEFAULT_DISPLAY_NAME = "Local Test Staff";
const DEFAULT_COUNTER_IDS = "1";

function sqlString(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function parseCounterIds(value) {
  const parts = value.split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) throw new Error("At least one Counter ID is required.");

  const ids = parts.map((part) => Number(part));
  if (ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    throw new Error("Counter IDs must be positive integers, separated by commas.");
  }
  return [...new Set(ids)];
}

function readHidden(prompt) {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== "function") {
    throw new Error("Run this script directly in an interactive Windows CMD or terminal so the password can be hidden.");
  }

  return new Promise((resolve, reject) => {
    let value = "";
    process.stdout.write(prompt);
    process.stdin.setEncoding("utf8");
    process.stdin.setRawMode(true);
    process.stdin.resume();

    const cleanup = () => {
      process.stdin.off("data", onData);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write("\n");
    };

    const onData = (chunk) => {
      for (const character of chunk) {
        if (character === "\u0003") {
          cleanup();
          reject(new Error("Cancelled."));
          return;
        }
        if (character === "\r" || character === "\n") {
          cleanup();
          resolve(value);
          return;
        }
        if (character === "\u0008" || character === "\u007f") {
          if (value.length > 0) {
            value = value.slice(0, -1);
            process.stdout.write("\b \b");
          }
          continue;
        }
        if (character >= " ") {
          value += character;
          process.stdout.write("*");
        }
      }
    };

    process.stdin.on("data", onData);
  });
}

function makePasswordHash(password) {
  const salt = randomBytes(16);
  const derived = pbkdf2Sync(password, salt, PASSWORD_ITERATIONS, 32, "sha256");
  return `pbkdf2-sha256$${PASSWORD_ITERATIONS}$${salt.toString("hex")}$${derived.toString("hex")}`;
}

function runWrangler(sqlFile) {
  if (process.platform === "win32") {
    const command = `npx wrangler d1 execute ${DATABASE_NAME} --local --file="${sqlFile}"`;
    const result = spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", command], {
      stdio: "inherit",
      windowsHide: true,
    });
    return result.status ?? 1;
  }

  const result = spawnSync("npx", [
    "wrangler", "d1", "execute", DATABASE_NAME, "--local", `--file=${sqlFile}`,
  ], { stdio: "inherit" });
  return result.status ?? 1;
}

async function main() {
  const username = (process.argv[2] || DEFAULT_USERNAME).trim().toLowerCase();
  const displayName = (process.argv[3] || DEFAULT_DISPLAY_NAME).trim();
  const counterIds = parseCounterIds(process.argv[4] || DEFAULT_COUNTER_IDS);

  if (!/^[a-z0-9._-]{3,50}$/.test(username)) {
    throw new Error("Username must be 3–50 characters using letters, numbers, dots, underscores or hyphens.");
  }
  if (displayName.length < 1 || displayName.length > 100) {
    throw new Error("Display name must contain 1–100 characters.");
  }

  console.log(`Local D1: ${DATABASE_NAME}`);
  console.log(`Staff username: ${username}`);
  console.log(`Display name: ${displayName}`);
  console.log(`Assigned Counter IDs: ${counterIds.join(", ")}`);
  console.log("The password is hidden while you type and is not saved to disk.\n");

  const password = await readHidden("Password (12–128 characters): ");
  const confirmation = await readHidden("Confirm password: ");
  if (password !== confirmation) throw new Error("Passwords do not match.");
  const characterCount = Array.from(password).length;
  const byteCount = Buffer.byteLength(password, "utf8");
  if (characterCount < 12 || characterCount > 128 || byteCount > 512) {
    throw new Error("Password must be 12–128 characters and no more than 512 UTF-8 bytes.");
  }

  const passwordHash = makePasswordHash(password);
  const userSql = sqlString(username);
  const displaySql = sqlString(displayName);
  const hashSql = sqlString(passwordHash);

  const statements = [
    `INSERT INTO Staff (username, password_hash, display_name, role, is_active)
     VALUES (${userSql}, ${hashSql}, ${displaySql}, 'staff', 1)
     ON CONFLICT(username) DO UPDATE SET
       password_hash = excluded.password_hash,
       display_name = excluded.display_name,
       role = 'staff',
       is_active = 1;`,
    `DELETE FROM Staff_Counter
     WHERE staff_id = (SELECT id FROM Staff WHERE username = ${userSql});`,
    ...counterIds.map((counterId) =>
      `INSERT INTO Staff_Counter (staff_id, counter_id)
       SELECT id, ${counterId} FROM Staff WHERE username = ${userSql};`
    ),
    `SELECT s.id, s.username, s.display_name, s.role, s.is_active,
            c.id AS counter_id, c.display_name AS counter_name
     FROM Staff s
     JOIN Staff_Counter sc ON sc.staff_id = s.id
     JOIN Counter c ON c.id = sc.counter_id
     WHERE s.username = ${userSql}
     ORDER BY c.id;`,
  ];

  const sqlFile = join(tmpdir(), `qms-local-staff-${randomBytes(8).toString("hex")}.sql`);
  writeFileSync(sqlFile, `${statements.join("\n\n")}\n`, { encoding: "utf8", flag: "wx" });

  try {
    console.log("\nCreating/updating the Staff account in LOCAL D1 only...\n");
    const status = runWrangler(sqlFile);
    if (status !== 0) {
      throw new Error(`Wrangler exited with status ${status}. The D1 batch is expected to roll back if any assignment fails.`);
    }
  } finally {
    try { rmSync(sqlFile, { force: true }); } catch { /* best-effort temporary-file cleanup */ }
  }

  console.log("\nLocal Staff account provisioned. Use the username and password you entered to sign in.");
  console.log("This helper did not write the plaintext password or target remote D1.");
}

main().catch((error) => {
  console.error(`\nUnable to provision local Staff: ${error instanceof Error ? error.message : "Unknown error"}`);
  process.exitCode = 1;
});
