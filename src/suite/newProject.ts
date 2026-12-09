// Start over: all profiles of all tools and the shared stackup back to a first
// visit. Preferences (unit, language, folded sections, panel heights) stay.
//
// The page reloads, so every tool starts exactly as on a first visit. The
// clearing happens at the start of the new page, before any tool reads its
// state: the old page still saves its profiles while it unloads. The cleared
// state is kept for this tab and can be brought back from a message, again
// across a reload.
import { tl } from '../i18n';
import { toast } from '../ui/dom';
import { loadProject, PROJECT_KEY } from './project';
import { STACK_STORAGE_KEY } from './stackup';

/** the stored state of the project and of each tool's last profile */
const STATE_KEYS = [PROJECT_KEY, STACK_STORAGE_KEY, 'impedance-params', 'via-params', 'via-board', 'xtalk-params'];
const CLEAR_KEY = 'new-project-clear';
const RESTORE_KEY = 'new-project-restore';
const UNDO_KEY = 'new-project-undo';
const SAID_KEY = 'new-project-said';

/** reload without the share-link part of the address: it carries the old parameters */
const reloadClean = () => location.replace(location.href.split('#')[0]);

type Backup = Record<string, string | null>;

const session = {
  get(k: string): string | null {
    try {
      return sessionStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string): boolean {
    try {
      sessionStorage.setItem(k, v);
      return true;
    } catch {
      return false;
    }
  },
  del(k: string): void {
    try {
      sessionStorage.removeItem(k);
    } catch {
      /* nothing stored then */
    }
  },
};

function readBackup(raw: string | null): Backup | null {
  if (!raw) return null;
  try {
    const b = JSON.parse(raw);
    return b && typeof b === 'object' ? (b as Backup) : null;
  } catch {
    return null;
  }
}

/**
 * Runs when this module is loaded, before the tools create their stores:
 * carries out a requested new start or restore.
 */
function applyPending(): void {
  if (typeof localStorage === 'undefined') return;
  const restore = readBackup(session.get(RESTORE_KEY));
  if (restore) {
    session.del(RESTORE_KEY);
    for (const k of STATE_KEYS) {
      const v = restore[k];
      if (typeof v === 'string') localStorage.setItem(k, v);
      else localStorage.removeItem(k);
    }
    session.set(SAID_KEY, 'restored');
    return;
  }
  if (!session.get(CLEAR_KEY)) return;
  session.del(CLEAR_KEY);
  const backup: Backup = {};
  for (const k of STATE_KEYS) backup[k] = localStorage.getItem(k);
  session.set(UNDO_KEY, JSON.stringify({ t: Date.now(), backup }));
  for (const k of STATE_KEYS) localStorage.removeItem(k);
  session.set(SAID_KEY, 'cleared');
}
applyPending();

/** Ask, then start over with a reload. False when the user said no. */
export function startNewProject(): boolean {
  const p = loadProject();
  const n = p.traces.length + p.vias.length + p.xtalks.length + p.channels.length;
  const q = tl`Neues Projekt beginnen? Alle ${n} Profile aller Werkzeuge und der Lagenaufbau gehen auf die Standardwerte zurück. Einstellungen wie Einheit und Sprache bleiben. Wer das Projekt noch braucht, sichert es vorher unter „Profile & Export“ mit „Projekt speichern“.`;
  if (!confirm(q)) return false;
  if (!session.set(CLEAR_KEY, '1')) {
    // without session storage there is no way back: clear right away
    for (const k of STATE_KEYS) localStorage.removeItem(k);
  }
  reloadClean();
  return true;
}

/** After the reload: say what happened and offer the way back (for a minute). */
export function offerProjectUndo(): void {
  const said = session.get(SAID_KEY);
  session.del(SAID_KEY);
  if (said === 'restored') {
    toast(tl('Altes Projekt wiederhergestellt'));
    return;
  }
  if (said !== 'cleared') return;
  let saved: { t: number; backup: Backup } | null = null;
  try {
    saved = JSON.parse(session.get(UNDO_KEY) ?? 'null');
  } catch {
    saved = null;
  }
  if (!saved || typeof saved.t !== 'number' || Date.now() - saved.t > 60_000 || !readBackup(JSON.stringify(saved.backup))) {
    toast(tl('Neues Projekt begonnen'));
    return;
  }
  const backup = saved.backup;
  toast(tl('Neues Projekt begonnen'), 'ok', 10_000, {
    label: tl('Rückgängig'),
    run: () => {
      if (!session.set(RESTORE_KEY, JSON.stringify(backup))) return;
      session.del(UNDO_KEY);
      reloadClean();
    },
  });
}
