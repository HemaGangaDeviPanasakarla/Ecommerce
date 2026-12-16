'use strict';

// Clicking the toolbar action opens the side panel.
chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((error) => console.warn('Could not enable side panel action:', error));
