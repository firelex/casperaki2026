/** How many words a text has (runs of non-space). */
export const words = (text: string) => (text.trim() ? text.trim().split(/\s+/u).length : 0);
