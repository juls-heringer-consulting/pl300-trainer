// Loads the exported question bank, skills map and tasks (data/*.json, or data/locked.json on the
// public site, see lock.js).
import { LOCKED_FILE } from './lock.js';

/**
 * keep: optional Set of skill ids. Skills outside it are left out (with groups that end up empty),
 * so readiness is measured on the skills the question bank can actually train.
 */
export function buildSkillsMap(raw, keep = null) {
  const skills = new Map();
  const domains = raw.domains.map((d) => {
    const skillIds = [];
    const groups = d.groups.map((g) => {
      const kept = g.skills.filter((s) => !keep || keep.has(s.id));
      for (const s of kept) {
        skills.set(s.id, { id: s.id, name: s.name, weight: s.weight, domainId: d.id, groupId: g.id, groupName: g.name });
        skillIds.push(s.id);
      }
      return { id: g.id, name: g.name, skillIds: kept.map((s) => s.id) };
    }).filter((g) => g.skillIds.length);
    return { id: d.id, name: d.name, weight: d.weight, officialRange: d.official_range, groups, skillIds };
  });
  const domain = (id) => domains.find((d) => d.id === id);
  return { source: raw.source, domains, skills, domain };
}

export function buildBank(questions) {
  const byId = new Map(questions.map((q) => [q.id, q]));
  const bySkill = new Map();
  for (const q of questions) {
    if (!bySkill.has(q.skill)) bySkill.set(q.skill, []);
    bySkill.get(q.skill).push(q);
  }
  return { questions, byId, bySkill };
}

export const DATA_FILES = ['skills.json', 'questions.json', 'tasks.json', 'meta.json'];

/**
 * The data files as { name: content }. On the public site they are encrypted in one file
 * (lock.js); then `unlock(box)` is called and must resolve with the files. Otherwise (local copy,
 * tests) the plain files are read.
 */
export async function fetchFiles(base, unlock = null) {
  const locked = await fetch(base + LOCKED_FILE, { cache: 'no-cache' });
  if (locked.ok) {
    if (!unlock) throw new Error('the question bank is locked');
    const files = await unlock(await locked.json());
    const missing = DATA_FILES.filter((name) => !(name in files));
    if (missing.length) throw new Error(`the question bank is incomplete (${missing.join(', ')} missing)`);
    return files;
  }
  const get = async (name) => {
    const res = await fetch(base + name, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`could not load ${name} (${res.status})`);
    return [name, await res.json()];
  };
  return Object.fromEntries(await Promise.all(DATA_FILES.map(get)));
}

export async function loadData(base = './data/', { unlock = null } = {}) {
  const files = await fetchFiles(base, unlock);
  const [skills, questions, tasks, meta] = DATA_FILES.map((name) => files[name]);
  const bank = buildBank(questions);
  // Only skills with at least one question count: a skill nobody can practise would cap readiness.
  return { skillsMap: buildSkillsMap(skills, new Set(bank.bySkill.keys())), bank, tasks, meta, rawSkills: skills };
}
