import { escapeHtml } from '../../../../utils.js';
import { runLiteralScript } from '../utils/literalScript.js';
/**
 * @file Contains the logic for the Tracker option in the Persistent Guides menu.
 * @description Opens a popup for creating and configuring trackers to monitor specific aspects of your story or characters.
 */

import { getContext, extensionName, debugLog, getPromptValue } from './guideExports.js'; // Import from central hub
import { executeTracker } from './trackerLogic.js';

/**
 * Extracts clean tracker content from a Stat Tracker message
 * Removes HTML structure, details tags, and summary elements
 * @param {string} messageContent - The full message content with HTML
 * @returns {string} - Clean tracker content only
 */
function extractCleanTrackerContent(messageContent) {
    if (!messageContent) {
        return '';
    }

    try {
        // Create a temporary DOM element to parse the HTML
        const tempDiv = new DOMParser().parseFromString(messageContent, 'text/html');

        // Find the Stat Tracker details section
        const statTrackerDetails = tempDiv.querySelector('details[data-tracker-type="stattracker"]');
        if (!statTrackerDetails) {
            debugLog('[TrackerGuide] No Stat Tracker details section found in message');
            return '';
        }

        // Find the content div within the details
        const contentDiv = statTrackerDetails.querySelector('div');
        if (!contentDiv) {
            debugLog('[TrackerGuide] No content div found in Stat Tracker details');
            return '';
        }

        // Get the inner HTML content, which preserves formatting tags like <strong> but removes structural tags
        const cleanContent = contentDiv.innerHTML || '';

        debugLog('[TrackerGuide] Extracted clean tracker content:', cleanContent);
        return cleanContent.trim();
    } catch (error) {
        debugLog('[TrackerGuide] Error extracting clean tracker content:', error);
        return '';
    }
}

export default async function trackerGuide() {
    debugLog('[TrackerGuide] Button clicked');

    try {
        // Get current chat context
        const context = getContext();

        // Load existing tracker config from chat metadata
        const existingConfig = context.chatMetadata?.[`${extensionName}_trackers`] || {};
        const defaultGuidePrompt = await getPromptValue('tracker.guidePrompt', '');
        const defaultTrackerPrompt = await getPromptValue('tracker.trackerPrompt', '');
        const trackerConfig = {
            enabled: existingConfig.enabled || false,
            messageCount: existingConfig.messageCount || 4,
            includeTrackerInGuide: existingConfig.includeTrackerInGuide || false,
            initialFormat: existingConfig.initialFormat || '> Distance {{char}} has moved in meters: 0',
            guidePrompt: existingConfig.guidePrompt || defaultGuidePrompt,
            trackerPrompt: existingConfig.trackerPrompt || defaultTrackerPrompt,
        };

        // Create popup using the same structure as edit guides popup
        const popup = document.createElement('dialog');
        popup.setAttribute('aria-label', 'Stat Tracker');
        popup.className = 'gg-popup';

        popup.innerHTML = `
			<div class="gg-popup-content">
				<div class="gg-popup-header">
					<h2>Tracker Configuration</h2>
					<button type="button" class="gg-popup-close" aria-label="Close Stat Tracker">&times;</button>
				</div>
								<div class="gg-popup-body">
					<div class="gg-popup-section">
						<div style="margin-bottom: 20px; padding: 15px; background: var(--SmartThemeBlurTintColor); border-radius: 8px; border-left: 4px solid var(--SmartThemeBorderColor);">
							<h4 style="margin: 0 0 10px 0; color: var(--SmartThemeBodyColor);">What is the Tracker?</h4>
							<p style="margin: 0; color: var(--SmartThemeBodyColor); line-height: 1.4;">
								The Tracker automatically runs before each message generation. It does 2 API calls:<br>
								1. Analyzes recent chat messages to extract information<br>
								2. Updates a persistent tracker with the new data<br>
								Perfect for tracking things like character movement, relationships, or story progress.
							</p>
						</div>

						<div style="display: flex; align-items: center; margin-bottom: 15px;">
							<input type="checkbox" id="trackerEnabled" ${trackerConfig.enabled ? 'checked' : ''} style="margin-right: 8px;">
							<label for="trackerEnabled" style="margin: 0; color: var(--SmartThemeBodyColor);">Enable Tracker</label>
						</div>

						<div class="gg-popup-section">
							<label for="trackerMessageCount" style="display: block; margin-bottom: 5px; color: var(--SmartThemeBodyColor);">Messages to Read Back:</label>
							<input type="number" id="trackerMessageCount" min="1" max="20" value="${Math.max(1, Math.min(20, Number(trackerConfig.messageCount) || 4))}" style="width: 80px; color: var(--SmartThemeBodyColor); background: var(--SmartThemeBlurTintColor); border: 1px solid var(--SmartThemeBorderColor); border-radius: 5px; padding: 4px;">
							<small style="color: var(--SmartThemeBodyColor); opacity: 0.8;">How many recent messages to check for updates (default: 4)</small>
						</div>

						<div class="gg-popup-section">
							<label for="trackerInitialFormat" style="display: block; margin-bottom: 5px; color: var(--SmartThemeBodyColor);">Initial Tracker Format:</label>
							<textarea id="trackerInitialFormat" rows="4" style="width: 100%; color: var(--SmartThemeBodyColor); background: var(--SmartThemeBlurTintColor); border: 1px solid var(--SmartThemeBorderColor); border-radius: 5px; padding: 8px;">${escapeHtml(trackerConfig.initialFormat)}</textarea>
							<small style="color: var(--SmartThemeBodyColor); opacity: 0.8;">Starting template for your tracker. Click "Setup Tracker" to create it.</small>
						</div>

						<div class="gg-popup-section">
							<label for="trackerGuidePrompt" style="display: block; margin-bottom: 5px; color: var(--SmartThemeBodyColor);">Guide Prompt:</label>
							<textarea id="trackerGuidePrompt" rows="4" style="width: 100%; color: var(--SmartThemeBodyColor); background: var(--SmartThemeBlurTintColor); border: 1px solid var(--SmartThemeBorderColor); border-radius: 5px; padding: 8px;">${escapeHtml(trackerConfig.guidePrompt)}</textarea>
							<small style="color: var(--SmartThemeBodyColor); opacity: 0.8;">Tells the AI what to look for in recent messages. Enable the checkbox below to also include current tracker state.</small>
						</div>

						<div class="gg-popup-section">
							<div style="display: flex; align-items: center; margin-bottom: 15px;">
								<input type="checkbox" id="trackerIncludeTrackerInGuide" ${trackerConfig.includeTrackerInGuide ? 'checked' : ''} style="margin-right: 8px;">
								<label for="trackerIncludeTrackerInGuide" style="margin: 0; color: var(--SmartThemeBodyColor);">Include Current Tracker in Guide Prompt Context</label>
							</div>
							<small style="color: var(--SmartThemeBodyColor); opacity: 0.8;">Enable this for trackers like mood that need to consider previous tracker state</small>
						</div>

						<div class="gg-popup-section">
							<label for="trackerTrackerPrompt" style="display: block; margin-bottom: 5px; color: var(--SmartThemeBodyColor);">Tracker Prompt:</label>
							<textarea id="trackerTrackerPrompt" rows="4" style="width: 100%; color: var(--SmartThemeBodyColor); background: var(--SmartThemeBlurTintColor); border: 1px solid var(--SmartThemeBorderColor); border-radius: 5px; padding: 8px;">${escapeHtml(trackerConfig.trackerPrompt)}</textarea>
							<small style="color: var(--SmartThemeBodyColor); opacity: 0.8;">Tells the AI how to update your tracker. Gets "Last Update" (from Guide Prompt) and "Tracker" (current tracker content)</small>
						</div>
					</div>
				</div>
				<div class="gg-popup-footer">
					<div style="display: flex; gap: 10px; margin-bottom: 10px;">
						<button class="gg-button gg-button-primary" id="trackerSetupButton">Setup Stat Tracker</button>
						<button class="gg-button gg-button-primary" id="trackerSyncButton">Sync Stat Tracker with Note</button>
					</div>
					<small style="color: var(--SmartThemeBodyColor); opacity: 0.8; margin-bottom: 10px; display: block;">Stat Tracker notes are automatically created when the tracker runs, showing the latest tracker information in the chat.</small>
					<div style="display: flex; gap: 10px;">
						<button class="gg-button gg-button-primary" id="trackerSaveButton">Save</button>
						<button class="gg-button gg-button-secondary" id="trackerRunButton">Run Stat Tracker</button>
						<button class="gg-button gg-button-secondary" id="trackerCloseButton">Close</button>
					</div>
				</div>
			</div>
		`;

        // Add event listeners
        const closeButton = popup.querySelector('.gg-popup-close');
        const closeButton2 = popup.querySelector('#trackerCloseButton');
        const saveButton = popup.querySelector('#trackerSaveButton');
        const setupButton = popup.querySelector('#trackerSetupButton');
        const syncButton = popup.querySelector('#trackerSyncButton');
        const runButton = popup.querySelector('#trackerRunButton');
        const enabledCheckbox = popup.querySelector('#trackerEnabled');
        const messageCountInput = popup.querySelector('#trackerMessageCount');
        const includeTrackerInGuideCheckbox = popup.querySelector('#trackerIncludeTrackerInGuide');
        const initialFormatTextarea = popup.querySelector('#trackerInitialFormat');
        const guidePromptTextarea = popup.querySelector('#trackerGuidePrompt');
        const trackerPromptTextarea = popup.querySelector('#trackerTrackerPrompt');

        // Flag to prevent multiple close operations
        let isPopupClosed = false;
        // Flag to prevent multiple tracker executions
        let isTrackerRunning = false;

        const closePopup = () => {
            if (isPopupClosed) return;
            isPopupClosed = true;
            popup.close();
            popup.remove();
        };

        const saveTrackerConfig = async () => {
            const newConfig = {
                enabled: enabledCheckbox.checked,
                messageCount: parseInt(messageCountInput.value) || 4,
                includeTrackerInGuide: includeTrackerInGuideCheckbox.checked,
                initialFormat: initialFormatTextarea.value,
                guidePrompt: guidePromptTextarea.value,
                trackerPrompt: trackerPromptTextarea.value,
            };

            // Save to chat metadata
            context.updateChatMetadata({
                [`${extensionName}_trackers`]: newConfig,
            }, false);

            debugLog('[TrackerGuide] Configuration saved:', newConfig);
            // Don't close popup after saving - let user continue configuring
        };

        closeButton.addEventListener('click', () => {
            if (!isPopupClosed) {
                closePopup();
            }
        });
        closeButton2.addEventListener('click', () => {
            if (!isPopupClosed) {
                closePopup();
            }
        });
        saveButton.addEventListener('click', saveTrackerConfig);
        setupButton.addEventListener('click', async () => {
            const initialFormat = initialFormatTextarea.value;
            if (initialFormat.trim() && getContext().chatMetadata === context.chatMetadata) {
                try {
                    await runLiteralScript(context,
                        '/inject id=tracker position=chat scan=true depth=0 role=system {{gg-prompt}}',
                        { prompt: context.substituteParams(initialFormat) },
                        { showOutput: false, handleExecutionErrors: true },
                    );
                    debugLog('[TrackerGuide] Tracker setup completed');
                } catch (error) {
                    console.error('[GuidedGenerations] Error setting up tracker:', error);
                }
            }
        });

        syncButton.addEventListener('click', async () => {
            try {
                // Find the last Stat Tracker note in the chat
                let lastStatTracker = null;
                debugLog('[TrackerGuide] Searching for Stat Tracker notes in chat...');

                for (let i = context.chat.length - 1; i >= 0; i--) {
                    const message = context.chat[i];
                    debugLog(`[TrackerGuide] Message ${i}: name="${message.name}", is_system=${message.is_system}, extra=`, message.extra);

                    if (message.extra && message.extra.type === 'stattracker') {
                        lastStatTracker = message;
                        debugLog('[TrackerGuide] Found Stat Tracker note:', message);
                        break;
                    }
                }

                if (lastStatTracker && lastStatTracker.mes) {
                    // Extract clean tracker content from the Stat Tracker message
                    const cleanTrackerContent = extractCleanTrackerContent(lastStatTracker.mes);

                    if (cleanTrackerContent) {
                        // Update the tracker injection with the clean tracker content
                        const injectionTemplate = await getPromptValue('tracker.trackerInjection', '');
                        const injectionPrompt = injectionTemplate.replaceAll('{{tracker}}', cleanTrackerContent);
                        const injectionCommand = '/inject id=tracker position=chat scan=true depth=1 role=system {{gg-prompt}}';
                        if (getContext().chatMetadata !== context.chatMetadata) return;
                        await runLiteralScript(context, injectionCommand, { prompt: injectionPrompt }, {
                            showOutput: false,
                            handleExecutionErrors: true,
                        });
                        debugLog('[TrackerGuide] Tracker synced with clean content from Stat Tracker note:', cleanTrackerContent);
                    } else {
                        debugLog('[TrackerGuide] Could not extract clean tracker content from Stat Tracker note');
                    }
                } else {
                    debugLog('[TrackerGuide] No Stat Tracker note found to sync with.');
                }
            } catch (error) {
                console.error('[GuidedGenerations] Error syncing tracker with Stat Tracker note:', error);
            }
        });

        runButton.addEventListener('click', async () => {
            // Prevent multiple tracker executions
            if (isTrackerRunning) {
                debugLog('[TrackerGuide] Tracker already running, ignoring click');
                return;
            }

            isTrackerRunning = true;
            runButton.disabled = true;
            runButton.textContent = 'Running...';

            try {
                if (getContext().chatMetadata !== context.chatMetadata) return;
                await saveTrackerConfig();
                // Close popup immediately before running tracker
                closePopup();
                // Execute tracker after popup is closed with force=true to override enabled check
                await executeTracker(false, true);
            } catch (error) {
                console.error('[TrackerGuide] Error running tracker:', error);
            } finally {
                // Reset button state (though popup is already closed)
                isTrackerRunning = false;
            }
        });

        // Close on outside click
        const handleOutsideClick = (e) => {
            if (e.target === popup && !isPopupClosed) {
                closePopup();
            }
        };

        popup.addEventListener('click', handleOutsideClick);

        // Add to body
        document.body.appendChild(popup);
        popup.addEventListener('cancel', event => {
            event.preventDefault();
            closePopup();
        });
        popup.showModal();

        debugLog('[TrackerGuide] Popup opened.');
    } catch (error) {
        console.error(`[GuidedGenerations] Error opening Tracker popup: ${error}`);
    }
}
