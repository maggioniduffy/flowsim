import { describe, expect, it, vi } from 'vitest';
import { attachDropZone } from '../src/ui/drop-zone';

function makeTarget() {
  const listeners = new Map<string, (event: Event) => void>();
  const classes = new Set<string>();
  const target = {
    dataset: {} as Record<string, string>,
    classList: { add: (name: string) => classes.add(name), remove: (name: string) => classes.delete(name) },
    addEventListener: (name: string, listener: (event: Event) => void) => listeners.set(name, listener),
  };
  return { target, classes, dispatch: (name: string, event: Event) => listeners.get(name)?.(event) };
}

describe('attachDropZone', () => {
  it('tracks nested file drag enter and leave without flicker', () => {
    const { target, classes, dispatch } = makeTarget();
    attachDropZone(target as unknown as HTMLElement, { accept: () => true, onFiles: vi.fn(), isDisabled: () => false, label: () => 'Drop files' });
    const drag = () => ({ dataTransfer: { types: ['Files'], files: [] }, preventDefault: vi.fn() }) as unknown as DragEvent;
    dispatch('dragenter', drag());
    dispatch('dragenter', drag());
    dispatch('dragleave', drag());
    expect(classes.has('is-dragover')).toBe(true);
    dispatch('dragleave', drag());
    expect(classes.has('is-dragover')).toBe(false);
  });

  it('filters dropped files and ignores disabled or non-file drags', () => {
    const { target, dispatch } = makeTarget();
    const onFiles = vi.fn();
    let disabled = false;
    attachDropZone(target as unknown as HTMLElement, { accept: file => file.name.endsWith('.json'), onFiles, isDisabled: () => disabled, label: () => 'Drop files' });
    const event = (types: string[], files: File[]) => ({ dataTransfer: { types, files }, preventDefault: vi.fn() }) as unknown as DragEvent;
    dispatch('dragenter', event(['Text'], []));
    dispatch('drop', event(['Files'], [new File([], 'case.json'), new File([], 'terrain.tif')]));
    expect(onFiles).toHaveBeenCalledWith([expect.objectContaining({ name: 'case.json' })]);
    disabled = true;
    onFiles.mockClear();
    const disabledDrop = event(['Files'], [new File([], 'case.json')]);
    dispatch('drop', disabledDrop);
    expect(onFiles).not.toHaveBeenCalled();
    // A disabled zone still cancels the drop so the browser does not open the file.
    expect(disabledDrop.preventDefault).toHaveBeenCalled();
  });
});
