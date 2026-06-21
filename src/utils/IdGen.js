let counter = 0;
export function newId(prefix = 'id') {
  return `${prefix}_${(++counter).toString(36).padStart(4, '0')}`;
}
