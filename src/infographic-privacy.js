export function publicInfographicCaption(value) {
  return String(value || '')
    .replace(/<(?:(?:@(?:!|&)?)|#)\d+>/g, '')
    .replace(/https?:\/\/[^\s<>]*discord(?:app)?\.(?:com|net)\/[^\s<>]*/gi, '')
    .trim();
}

