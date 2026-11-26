export function sanitizeText(value: string): string {
  const withoutTags = value.replace(/<[^>]*>?/gm, '');
  let clean = '';
  for (let i = 0; i < withoutTags.length; i += 1) {
    const code = withoutTags.charCodeAt(i);
    if (code >= 32 && code !== 127) {
      clean += withoutTags[i];
    }
  }
  return clean.trim();
}

export function sanitizePhone(phone: string): string {
  return phone.replace(/[^\d]/g, '').slice(-10);
}
