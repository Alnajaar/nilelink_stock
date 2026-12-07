interface ModalInertState {
  count: number;
  previousInert: boolean;
  previousAttribute: boolean;
}

const inertStates = new WeakMap<HTMLElement, ModalInertState>();

export function lockBackgroundForModal(): () => void {
  const root = document.getElementById('root');
  if (!root) return () => undefined;

  let state = inertStates.get(root);
  if (!state) {
    state = {
      count: 0,
      previousInert: (root as HTMLElement & { inert?: boolean }).inert === true,
      previousAttribute: root.hasAttribute('inert')
    };
    inertStates.set(root, state);
  }

  state.count += 1;
  (root as HTMLElement & { inert?: boolean }).inert = true;
  root.setAttribute('inert', '');

  let released = false;
  return () => {
    if (released) return;
    released = true;

    const current = inertStates.get(root);
    if (!current) return;

    current.count = Math.max(0, current.count - 1);
    if (current.count !== 0) return;

    (root as HTMLElement & { inert?: boolean }).inert = current.previousInert;
    if (current.previousAttribute) {
      root.setAttribute('inert', '');
    } else {
      root.removeAttribute('inert');
    }
    inertStates.delete(root);
  };
}
