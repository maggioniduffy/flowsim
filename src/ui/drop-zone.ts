export type DropZoneOptions = {
  accept(file: File): boolean;
  onFiles(files: File[]): void;
  isDisabled(): boolean;
  label(): string;
};

export function attachDropZone(target: HTMLElement, options: DropZoneOptions): void {
  let enterDepth = 0;
  const clear = () => {
    enterDepth = 0;
    target.classList.remove('is-dragover');
  };
  const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
  target.addEventListener('dragenter', (event) => {
    if (!hasFiles(event) || options.isDisabled()) return;
    event.preventDefault();
    enterDepth++;
    target.dataset.dropLabel = options.label();
    target.classList.add('is-dragover');
  });
  target.addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return;
    // Always cancel so a drop while disabled does not navigate to the file.
    event.preventDefault();
    if (options.isDisabled()) return;
    target.dataset.dropLabel = options.label();
  });
  target.addEventListener('dragleave', (event) => {
    if (!hasFiles(event) || options.isDisabled()) return;
    event.preventDefault();
    enterDepth = Math.max(0, enterDepth - 1);
    if (enterDepth === 0) clear();
  });
  target.addEventListener('drop', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    if (options.isDisabled()) { clear(); return; }
    const files = Array.from(event.dataTransfer?.files ?? []).filter(options.accept);
    clear();
    if (files.length) options.onFiles(files);
  });
  target.addEventListener('dragend', clear);
}
