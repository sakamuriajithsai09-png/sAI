import { describe, expect, it } from 'vitest';
import { appTask, websiteTask } from '@/lib/pc-automation';

describe('PC launch safety', () => {
  it.each(['notepad', 'calculator', 'paint'])('allows reviewed app %s', id => {
    expect(appTask(id)).toEqual({ version: 1, kind: 'app', target: id });
  });
  it.each(['cmd', 'powershell', 'notepad.exe & calc', '../app.exe'])('rejects non-allowlisted app %s', id => {
    expect(() => appTask(id)).toThrow();
  });
  it('allows an HTTPS website request', () => {
    expect(websiteTask('https://www.wikipedia.org')).toEqual({ version: 1, kind: 'website', target: 'https://www.wikipedia.org/' });
  });
  it.each(['http://example.com', 'javascript:alert(1)', 'file:///C:/Windows', 'https://user:pass@example.com', 'https://localhost', 'https://127.0.0.1', 'https://example.local', 'https://example.com:444', 'https://[::1]'])('rejects unsafe website %s', url => {
    expect(() => websiteTask(url)).toThrow();
  });
});