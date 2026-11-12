export const pcApps = [
  { id: 'notepad', name: 'Notepad', detail: 'Text editor' },
  { id: 'calculator', name: 'Calculator', detail: 'Windows calculator' },
  { id: 'paint', name: 'Paint', detail: 'Drawing app' },
] as const;

export type PcTask = { version: 1; kind: 'app'; target: string } | { version: 1; kind: 'website'; target: string };

export function validateWebsite(value: string): string {
  const url = new URL(value.trim());
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !url.hostname.includes('.') || /^[\d.]+$/.test(url.hostname) || url.hostname.includes(':') || /(^|\.)(localhost|local|internal|test|invalid)$/.test(url.hostname)) {
    throw new Error('Enter a public HTTPS website without a login or custom port.');
  }
  return url.href;
}

export function appTask(id: string): PcTask {
  if (!pcApps.some(app => app.id === id)) throw new Error('This app is not supported.');
  return { version: 1, kind: 'app', target: id };
}

export function websiteTask(value: string): PcTask {
  return { version: 1, kind: 'website', target: validateWebsite(value) };
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadPcTask(task: PcTask) {
  const validated = task.kind === 'app' ? appTask(task.target) : websiteTask(task.target);
  downloadBlob(new Blob([JSON.stringify(validated, null, 2)], { type: 'application/json' }), 'launch.jarvis.json');
}