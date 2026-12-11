#!/usr/bin/env node

const LEVEL_MIN = 1;
const LEVEL_MAX = 99;
const PAGE_SIZE = 1000;

function usage() {
  console.log('Usage: node scripts/set-all-levels.mjs --level <1-99> [--apply]');
  console.log('Without --apply, this script only previews the changes.');
}

function xpNeeded(level) {
  return level <= 3 ? 4000 : 8500;
}

function xpAtLevel(level) {
  let xp = 0;
  for (let current = 1; current < level; current++) xp += xpNeeded(current);
  return xp;
}

function getLevel(xp) {
  let level = 1;
  let remaining = Math.max(0, Number(xp) || 0);
  while (level < LEVEL_MAX && remaining >= xpNeeded(level)) {
    remaining -= xpNeeded(level);
    level++;
  }
  return level;
}

function xpForLevel(xp, targetLevel) {
  const currentLevel = getLevel(xp);
  if (currentLevel === targetLevel) return Number(xp) || 0;

  const progress = Math.max(0, (Number(xp) || 0) - xpAtLevel(currentLevel));
  const maxProgress = targetLevel === LEVEL_MAX
    ? progress
    : Math.min(progress, xpNeeded(targetLevel) - 1);
  return xpAtLevel(targetLevel) + maxProgress;
}

function getArgs() {
  const args = process.argv.slice(2);
  let level;
  let apply = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--level') {
      level = Number(args[++i]);
    } else if (args[i] === '--apply') {
      apply = true;
    } else if (args[i] === '--help' || args[i] === '-h') {
      usage();
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${args[i]}`);
    }
  }

  if (!Number.isInteger(level) || level < LEVEL_MIN || level > LEVEL_MAX) {
    usage();
    throw new Error(`Level must be an integer from ${LEVEL_MIN} to ${LEVEL_MAX}.`);
  }
  return { level, apply };
}

async function main() {
  const { level, apply } = getArgs();
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment.');
  }

  const baseUrl = new URL(supabaseUrl);
  const headers = {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`
  };
  const profiles = [];

  for (let offset = 0; ; offset += PAGE_SIZE) {
    const url = new URL('/rest/v1/grank_profiles', baseUrl);
    url.searchParams.set('select', 'username_key,username,xp');
    url.searchParams.set('order', 'username_key.asc');
    const response = await fetch(url, {
      headers: { ...headers, Range: `${offset}-${offset + PAGE_SIZE - 1}`, 'Range-Unit': 'items' }
    });
    if (!response.ok) throw new Error(`Profile lookup failed (${response.status}): ${await response.text()}`);

    const page = await response.json();
    profiles.push(...page);
    if (page.length < PAGE_SIZE) break;
  }

  if (profiles.length === 0) {
    console.log('No online profiles found.');
    return;
  }

  const changes = profiles.map(profile => ({
    profile,
    oldLevel: getLevel(profile.xp),
    newXp: xpForLevel(profile.xp, level)
  }));
  const changed = changes.filter(({ profile, newXp }) => Number(profile.xp) !== newXp);

  console.log(`${apply ? 'Applying' : 'Dry run:'} set level ${level} for ${profiles.length} online profile(s).`);
  console.log(`${changed.length} profile(s) will have XP changed; within-level progress is preserved where possible.`);
  for (const { profile, oldLevel, newXp } of changed.slice(0, 10)) {
    console.log(`  ${profile.username}: level ${oldLevel} -> ${level}, XP ${profile.xp} -> ${newXp}`);
  }
  if (changed.length > 10) console.log(`  ...and ${changed.length - 10} more`);
  if (!apply) {
    console.log('No data was changed. Re-run with --apply to write these updates.');
    return;
  }

  let updated = 0;
  for (const { profile, newXp } of changed) {
    const url = new URL('/rest/v1/grank_profiles', baseUrl);
    url.searchParams.set('username_key', `eq.${profile.username_key}`);
    const response = await fetch(url, {
      method: 'PATCH',
      headers: { ...headers, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ xp: newXp, updated_at: new Date().toISOString() })
    });
    if (!response.ok) {
      throw new Error(`Update failed for ${profile.username} after ${updated} update(s) (${response.status}): ${await response.text()}`);
    }
    updated++;
  }
  console.log(`Updated ${updated} online profile(s).`);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
