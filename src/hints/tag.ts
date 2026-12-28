/** Wraps a piece of a prompt in a tag; null when there is nothing to wrap. */
export const tag = (name: string, value?: string | null) => (value?.trim() ? `<${name}>${value.trim()}</${name}>` : null);
