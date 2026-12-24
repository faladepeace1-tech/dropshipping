import { hasBuyerView, renderBuyerView, mountBuyerView } from './workspace-view-buyer.js';
import { hasProjectView, renderProjectView, mountProjectView } from './workspace-view-project.js';
import { hasActionView, renderActionView, mountActionView } from './workspace-view-actions.js';

export function hasWorkspaceView(id) {
  return hasBuyerView(id) || hasProjectView(id) || hasActionView(id);
}

export function renderWorkspaceView(id, ctx) {
  if (hasBuyerView(id)) return renderBuyerView(id, ctx);
  if (hasProjectView(id)) return renderProjectView(id, ctx);
  if (hasActionView(id)) return renderActionView(id, ctx);
  return '';
}

export function mountWorkspaceView(id, ctx) {
  if (hasBuyerView(id)) return mountBuyerView(id, ctx);
  if (hasProjectView(id)) return mountProjectView(id, ctx);
  if (hasActionView(id)) return mountActionView(id, ctx);
  return () => {};
}
