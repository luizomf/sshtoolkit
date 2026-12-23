/** Escape text that goes into an HTML template. */
export function escapeHtml(value: string | undefined): string {
  if (!value) return '';
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Tie each label in a generated form to the field beside it. */
export function linkLabels(form: HTMLElement, prefix: string): void {
  form.querySelectorAll<HTMLElement>('.form-group [data-field]').forEach((field) => {
    const label = field.closest('.form-group')?.querySelector('label:not(.toggle)');
    if (!label) return;
    field.id = `${prefix}-${field.dataset.field}`;
    label.setAttribute('for', field.id);
  });
}
