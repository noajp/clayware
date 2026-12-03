// A command's own name in words: `gmail_modify_labels` on Gmail reads
// "Modify labels". The service's name in front says nothing on the service's
// own page. Pure.

export function commandLabel(name: string, connection: { name: string; preset: string | null }): string {
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[\s_.\-/]+/).filter(Boolean);
  const services = new Set([connection.name, connection.preset ?? ''].flatMap((s) => s.toLowerCase().split(/[\s_.\-/]+/)).filter(Boolean));
  const rest = words.length > 1 && services.has(words[0].toLowerCase()) ? words.slice(1) : words;
  // A word all in capitals (an initialism, "PR") keeps them.
  const text = rest.map((w) => (w.length > 1 && w === w.toUpperCase() ? w : w.toLowerCase())).join(' ');
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : name;
}
