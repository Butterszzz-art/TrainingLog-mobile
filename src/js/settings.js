const SETTINGS_PREFIX = 'settings_';
const SETTINGS_LOAD_ERROR_MESSAGE = 'Settings could not be loaded. Please try again later.';
const DEFAULT_ATHLETE_ARCHETYPE = 'recreational';
const ATHLETE_ARCHETYPE_CONFIGS = Object.freeze({
  bodybuilder: Object.freeze({
    label: 'Bodybuilder',
    shortDescription: 'Physique-focused training centered on hypertrophy, symmetry, and conditioning.',
    defaultDashboardEmphasis: 'physique and hypertrophy',
    defaultCheckInStyle: 'weekly physique-focused',
    defaultProgressEmphasis: 'muscle gain and symmetry',
    defaultComplianceEmphasis: 'nutrition and posing consistency'
  }),
  powerlifter: Object.freeze({
    label: 'Powerlifter',
    shortDescription: 'Strength-first training aimed at improving squat, bench, and deadlift performance.',
    defaultDashboardEmphasis: 'strength performance',
    defaultCheckInStyle: 'performance and recovery',
    defaultProgressEmphasis: '1RM and volume landmarks',
    defaultComplianceEmphasis: 'program execution'
  }),
  hybrid: Object.freeze({
    label: 'Hybrid',
    shortDescription: 'Balanced focus on strength, muscle growth, and overall athletic conditioning.',
    defaultDashboardEmphasis: 'balanced strength and conditioning',
    defaultCheckInStyle: 'balanced performance and body composition',
    defaultProgressEmphasis: 'mixed performance and physique trends',
    defaultComplianceEmphasis: 'training and recovery balance'
  }),
  recreational: Object.freeze({
    label: 'Recreational',
    shortDescription: 'General fitness approach built around consistency, health, and sustainable progress.',
    defaultDashboardEmphasis: 'consistency and wellness',
    defaultCheckInStyle: 'habit-first quick check-in',
    defaultProgressEmphasis: 'overall fitness trend',
    defaultComplianceEmphasis: 'habit adherence'
  })
});

function getActiveUsername() {
  if (typeof window !== 'undefined') {
    if (window.currentUser) return window.currentUser;
    const savedUser = window.localStorage?.getItem('fitnessAppUser');
    if (savedUser) return savedUser;
    const legacy = window.localStorage?.getItem('currentUser');
    if (legacy) return legacy;
  }
  return null;
}

function getSettingsStorageKey() {
  const user = getActiveUsername();
  return user ? `${SETTINGS_PREFIX}${user}` : `${SETTINGS_PREFIX}guest`;
}

function getSettingsStorageKeyForUser(userId) {
  const resolved = typeof userId === 'string' ? userId.trim() : '';
  return `${SETTINGS_PREFIX}${resolved || 'guest'}`;
}

function normalizeAthleteArchetype(archetype) {
  const normalized = typeof archetype === 'string' ? archetype.trim().toLowerCase() : '';
  if (Object.prototype.hasOwnProperty.call(ATHLETE_ARCHETYPE_CONFIGS, normalized)) {
    return normalized;
  }
  return DEFAULT_ATHLETE_ARCHETYPE;
}

function getArchetypeConfig(archetype) {
  return ATHLETE_ARCHETYPE_CONFIGS[normalizeAthleteArchetype(archetype)];
}

function renderAthleteArchetypeOptions(selectedArchetype) {
  const selected = normalizeAthleteArchetype(selectedArchetype);
  return Object.entries(ATHLETE_ARCHETYPE_CONFIGS)
    .map(([value, config]) => `<option value="${value}" ${selected === value ? 'selected' : ''}>${config.label}</option>`)
    .join('');
}

function renderAthleteArchetypeDescriptionList() {
  return Object.values(ATHLETE_ARCHETYPE_CONFIGS)
    .map((config) => `<li><strong>${escapeHtml(config.label)}:</strong> ${escapeHtml(config.shortDescription)}</li>`)
    .join('');
}

function readStoredSettingsForUser(userId) {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(getSettingsStorageKeyForUser(userId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch (error) {
    console.warn('Unable to parse stored settings', error);
    return {};
  }
}

function writeStoredSettingsForUser(userId, settings) {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(getSettingsStorageKeyForUser(userId), JSON.stringify(settings));
}

function getAthleteArchetype(userId) {
  const profile = readStoredSettingsForUser(userId)?.profile;
  return normalizeAthleteArchetype(profile?.athleteArchetype);
}

function setAthleteArchetype(userId, archetype) {
  const nextArchetype = normalizeAthleteArchetype(archetype);
  const existing = { ...getDefaultSettings(), ...readStoredSettingsForUser(userId) };
  const next = {
    ...existing,
    profile: {
      ...(existing.profile || {}),
      athleteArchetype: nextArchetype
    }
  };
  writeStoredSettingsForUser(userId, next);
  return nextArchetype;
}

function readStoredSettings() {
  return readStoredSettingsForUser(getActiveUsername());
}

function applySettingsToUI(settings) {
  const unit = settings.unit;
  const theme = settings.theme;
  const streakReminderEnabled = settings.streakReminderEnabled;
  const streakReminderTime = settings.streakReminderTime;
  const autoIncrement = settings.autoIncrement;

  if (unit) {
    const unitSelect = document.getElementById('defaultUnit');
    if (unitSelect) unitSelect.value = unit;
    const weightUnitSelect = document.getElementById('weightUnit');
    if (weightUnitSelect) weightUnitSelect.value = unit;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('defaultWeightUnit', unit);
    }
  }

  if (theme) {
    const themeSelect = document.getElementById('theme');
    if (themeSelect) themeSelect.value = theme;
    const legacyThemeSelect = document.getElementById('themeSelect');
    if (legacyThemeSelect) legacyThemeSelect.value = theme;
    if (typeof applyTheme === 'function') {
      applyTheme(theme);
    } else if (typeof localStorage !== 'undefined') {
      localStorage.setItem('theme', theme);
    }
  }

  const reminderEnabledCheckbox = document.getElementById('streakReminderEnabled');
  if (reminderEnabledCheckbox) {
    reminderEnabledCheckbox.checked = Boolean(streakReminderEnabled);
  }

  const reminderTimeInput = document.getElementById('streakReminderTime');
  if (reminderTimeInput) {
    reminderTimeInput.value = typeof streakReminderTime === 'string' && streakReminderTime
      ? streakReminderTime
      : '19:00';
    reminderTimeInput.disabled = !Boolean(streakReminderEnabled);
  }

  if (typeof autoIncrement === 'boolean' && typeof localStorage !== 'undefined') {
    const toggle = document.getElementById('autoIncrementSetting') || document.getElementById('autoIncrementToggle');
    if (toggle) toggle.checked = autoIncrement;
    localStorage.setItem('autoIncrementEnabled', String(autoIncrement));
  }

  const profile = settings.profile || {};
  profile.athleteArchetype = normalizeAthleteArchetype(profile.athleteArchetype);
  const athleteInfo = profile.athleteInfo || {};
  const phaseSettings = profile.phaseSettings || {};
  const goals = profile.goals || {};

  const setValue = (id, value) => {
    const el = document.getElementById(id);
    if (el && value !== undefined && value !== null) el.value = value;
  };

  setValue('athleteInfoName', athleteInfo.name || '');
  setValue('profileAthleteArchetype', profile.athleteArchetype || DEFAULT_ATHLETE_ARCHETYPE);
  setValue('athleteInfoCurrentWeight', athleteInfo.currentWeight ?? '');
  setValue('athleteInfoHeight', athleteInfo.height || '');
  setValue('athleteInfoDivision', athleteInfo.divisionClass || '');

  setValue('profileCurrentPhase', phaseSettings.currentPhase || '');
  setValue('profileStartDate', phaseSettings.startDate || '');
  setValue('profileShowDate', phaseSettings.showDate || '');
  setValue('profileTargetStageWeight', phaseSettings.targetStageWeight ?? '');
  setValue('profileCheckInDay', phaseSettings.checkInDay || 'Sunday');
  setValue('profileCardioBaseline', phaseSettings.cardioBaseline || '');
  setValue('profilePosingFrequency', phaseSettings.posingFrequency || '');

  setValue('profileMacroTargets', goals.macroTargets || '');
  setValue('profileStepsTarget', goals.stepsTarget ?? '');
  setValue('profileCardioTarget', goals.cardioTarget || '');
  setValue('profileSleepTarget', goals.sleepTarget ?? '');
}

function getDefaultSettings() {
  if (typeof localStorage === 'undefined') {
    return { unit: 'kg', theme: 'light' };
  }
  return {
    unit: localStorage.getItem('defaultWeightUnit') || 'kg',
    theme: localStorage.getItem('theme') || 'light',
    streakReminderEnabled: false,
    streakReminderTime: '19:00',
    autoIncrement: localStorage.getItem('autoIncrementEnabled') !== 'false',
    profile: {
      athleteArchetype: DEFAULT_ATHLETE_ARCHETYPE,
      athleteInfo: {},
      phaseSettings: {},
      goals: {}
    }
  };
}

// `options.quiet` is used by autosave: no toast, the open page shows a small
// "Saved" mark instead (see flashSettingsSaved).
function saveSettings(event, options = {}) {
  if (event) event.preventDefault();

  const container = document.getElementById('settingsFormContainer');
  if (!container) {
    console.warn('[Settings:saveSettings] Missing #settingsFormContainer container.');
    return;
  }
  const existingSettings = getHydratedSettingsSnapshot();
  const existingProfile = existingSettings.profile || {};
  const unitField = container.querySelector('#defaultUnit');
  const themeField = container.querySelector('#theme');
  const reminderEnabledField = container.querySelector('#streakReminderEnabled');
  const reminderTimeField = container.querySelector('#streakReminderTime');
  const autoIncrementField = container.querySelector('#autoIncrementSetting') || document.getElementById('autoIncrementToggle');

  const settings = {
    unit: unitField ? unitField.value : getDefaultSettings().unit,
    theme: themeField ? themeField.value : getDefaultSettings().theme,
    streakReminderEnabled: reminderEnabledField ? Boolean(reminderEnabledField.checked) : false,
    streakReminderTime: reminderTimeField && reminderTimeField.value ? reminderTimeField.value : '19:00',
    autoIncrement: autoIncrementField ? Boolean(autoIncrementField.checked) : getDefaultSettings().autoIncrement,
    profile: {
      ...existingProfile,
      athleteArchetype: normalizeAthleteArchetype(
        container.querySelector('#profileAthleteArchetype')?.value || existingProfile.athleteArchetype
      ),
      athleteInfo: {
        name: container.querySelector('#athleteInfoName')?.value?.trim() || '',
        currentWeight: toNumberOrNull(container.querySelector('#athleteInfoCurrentWeight')?.value),
        height: container.querySelector('#athleteInfoHeight')?.value?.trim() || '',
        divisionClass: container.querySelector('#athleteInfoDivision')?.value?.trim() || ''
      },
      phaseSettings: {
        currentPhase: container.querySelector('#profileCurrentPhase')?.value || 'improvement',
        startDate: container.querySelector('#profileStartDate')?.value || null,
        showDate: container.querySelector('#profileShowDate')?.value || null,
        targetStageWeight: toNumberOrNull(container.querySelector('#profileTargetStageWeight')?.value),
        checkInDay: container.querySelector('#profileCheckInDay')?.value || 'Sunday',
        cardioBaseline: container.querySelector('#profileCardioBaseline')?.value?.trim() || '',
        posingFrequency: container.querySelector('#profilePosingFrequency')?.value?.trim() || ''
      },
      goals: {
        macroTargets: container.querySelector('#profileMacroTargets')?.value?.trim() || '',
        stepsTarget: toNumberOrNull(container.querySelector('#profileStepsTarget')?.value),
        cardioTarget: container.querySelector('#profileCardioTarget')?.value?.trim() || '',
        sleepTarget: toNumberOrNull(container.querySelector('#profileSleepTarget')?.value)
      }
    }
  };

  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(getSettingsStorageKey(), JSON.stringify(settings));
  }
  applySettingsToUI(settings);
  renderProfileGamificationSummary(container);
  syncProfilePhaseSettings(settings.profile);

  if (options.quiet) {
    flashSettingsSaved();
  } else if (typeof showToast === 'function') {
    showToast('Settings saved');
  }

  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('traininglog:settings-saved', { detail: settings }));
  }
}

function syncProfilePhaseSettings(profile) {
  const phaseApi = getPhaseSetupApi();
  if (!phaseApi) return;
  const current = phaseApi.getCurrentPhaseState?.() || phaseApi.initializeDefaultPhaseState?.() || {};
  const next = {
    ...current,
    athleteName: profile?.athleteInfo?.name || current.athleteName || '',
    currentWeight: profile?.athleteInfo?.currentWeight ?? current.currentWeight,
    division: profile?.athleteInfo?.divisionClass || current.division || '',
    mode: profile?.phaseSettings?.currentPhase || current.mode || 'improvement',
    startDate: profile?.phaseSettings?.startDate || current.startDate || null,
    showDate: profile?.phaseSettings?.showDate || current.showDate || null,
    targetStageWeight: profile?.phaseSettings?.targetStageWeight ?? current.targetStageWeight,
    checkInDay: profile?.phaseSettings?.checkInDay || current.checkInDay || 'Sunday',
    cardioBaseline: profile?.phaseSettings?.cardioBaseline || current.cardioBaseline || '',
    posingFrequency: profile?.phaseSettings?.posingFrequency || current.posingFrequency || ''
  };
  phaseApi.saveCurrentPhaseState?.(null, next);
}

function hydrateProfileFromPhaseState(settings) {
  const phaseApi = getPhaseSetupApi();
  const existingProfile = settings.profile || {};
  const baseProfile = {
    athleteArchetype: normalizeAthleteArchetype(existingProfile.athleteArchetype),
    athleteInfo: {},
    phaseSettings: {},
    goals: {},
    ...existingProfile
  };
  if (!phaseApi) {
    return {
      ...settings,
      profile: baseProfile
    };
  }
  const phaseState = phaseApi.getCurrentPhaseState?.() || phaseApi.initializeDefaultPhaseState?.();
  if (!phaseState) {
    return {
      ...settings,
      profile: baseProfile
    };
  }
  return {
    ...settings,
    profile: {
      ...baseProfile,
      athleteInfo: {
        ...(baseProfile.athleteInfo || {}),
        name: settings.profile?.athleteInfo?.name || phaseState.athleteName || '',
        currentWeight: settings.profile?.athleteInfo?.currentWeight ?? phaseState.currentWeight,
        divisionClass: settings.profile?.athleteInfo?.divisionClass || phaseState.division || ''
      },
      phaseSettings: {
        ...(baseProfile.phaseSettings || {}),
        currentPhase: settings.profile?.phaseSettings?.currentPhase || phaseState.mode || 'improvement',
        startDate: settings.profile?.phaseSettings?.startDate || phaseState.startDate || null,
        showDate: settings.profile?.phaseSettings?.showDate || phaseState.showDate || null,
        targetStageWeight: settings.profile?.phaseSettings?.targetStageWeight ?? phaseState.targetStageWeight,
        checkInDay: settings.profile?.phaseSettings?.checkInDay || phaseState.checkInDay || 'Sunday',
        cardioBaseline: settings.profile?.phaseSettings?.cardioBaseline || phaseState.cardioBaseline || '',
        posingFrequency: settings.profile?.phaseSettings?.posingFrequency || phaseState.posingFrequency || ''
      }
    }
  };
}

function renderProfileGamificationSummary(container = document) {
  const userId = getActiveUsername() || 'guest';
  const summary = typeof window.getGamificationSummary === 'function'
    ? window.getGamificationSummary(userId)
    : (typeof window.getGamificationState === 'function' ? window.getGamificationState(userId) : null);
  if (!summary) return;
  const level = summary.level ?? '—';
  const totalXp = summary.totalXp ?? '—';
  const streak = summary.streak ?? '—';
  const badges = Array.isArray(summary.badges) ? summary.badges.length : (summary.badgeCount ?? '—');

  const setText = (id, value) => {
    const el = container.querySelector(`#${id}`) || document.getElementById(id);
    if (el) el.textContent = String(value);
  };
  setText('profileGamificationLevel', level);
  setText('profileGamificationXp', totalXp);
  setText('profileGamificationStreak', streak);
  setText('profileGamificationBadges', badges);
}

function getProfileSnapshot() {
  const hydrated = hydrateProfileFromPhaseState({ ...getDefaultSettings(), ...readStoredSettings() });
  return hydrated.profile || {};
}

function getHydratedSettingsSnapshot() {
  return hydrateProfileFromPhaseState({ ...getDefaultSettings(), ...readStoredSettings() });
}

function formatProfileValue(value, fallback = '—') {
  if (value === null || value === undefined) return fallback;
  const text = String(value).trim();
  return text ? text : fallback;
}

function escapeHtmlAttribute(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function renderSeasonArchiveMarkup({ phaseSettings, userId }) {
  const archive = window.checkinEngine?.buildSeasonArchive
    ? window.checkinEngine.buildSeasonArchive(
      {
        mode: phaseSettings.currentPhase,
        startDate: phaseSettings.startDate,
        prepStartDate: phaseSettings.prepStartDate || phaseSettings.startDate,
        showDate: phaseSettings.showDate
      },
      window.checkinEngine.loadCheckIns?.(userId) || []
    )
    : null;

  if (!archive || !Array.isArray(archive.timeline) || !archive.timeline.length) {
    return '<p class="season-archive-empty">Set a show date to unlock season archive milestones.</p>';
  }

  const timelineItems = archive.timeline.map((entry) => {
    const photoHookSummary = entry.photoHooks
      .map((hook) => `${hook.view}: ${hook.hasPhoto ? 'saved' : 'pending'}`)
      .join(' · ');
    return `
      <li class="season-archive-item">
        <div class="season-archive-row">
          <strong>${escapeHtml(entry.label)}</strong>
          <span>${escapeHtml(entry.date || 'TBD')}</span>
        </div>
        <div class="season-archive-meta">
          ${entry.hasLinkedCheckIn
      ? `Linked check-in: ${escapeHtml(entry.linkedCheckInDate)}${entry.linkedCheckInWeekLabel ? ` · ${escapeHtml(entry.linkedCheckInWeekLabel)}` : ''}`
      : 'Linked check-in: pending'}
        </div>
        <div class="season-archive-meta">Photo hooks: ${escapeHtml(photoHookSummary)}</div>
      </li>
    `;
  }).join('');

  const compareItems = archive.comparisons.map((item) => (
    `<li>${escapeHtml(item.label)} <em>(${escapeHtml(item.status)})</em></li>`
  )).join('');

  return `
    <div class="season-archive">
      <p class="season-archive-summary">
        ${archive.hasAnyLinkedCheckIn
      ? 'Season milestones are now tied to available check-ins and photo slots.'
      : 'Milestones are generated. Add check-ins to link each waypoint automatically.'}
      </p>
      <ol class="season-archive-list">${timelineItems}</ol>
      <h4>Comparison View Queue</h4>
      <ul class="season-archive-compare">${compareItems}</ul>
    </div>
  `;
}

function renderProfileTab() {
  const container = document.getElementById('profileTabContent');
  if (!container) {
    console.warn('[Settings:renderProfileTab] Missing #profileTabContent container.');
    console.warn('[Settings] renderProfileTab aborted because #profileTabContent is missing.');
    return;
  }

  const profile = getProfileSnapshot();
  const athleteInfo = profile.athleteInfo || {};
  const phaseSettings = profile.phaseSettings || {};
  const goals = profile.goals || {};
  const selectedPhase = phaseSettings.currentPhase || 'improvement';
  const selectedCheckInDay = phaseSettings.checkInDay || 'Sunday';
  const selectedArchetype = normalizeAthleteArchetype(profile.athleteArchetype);
  const selectedArchetypeConfig = getArchetypeConfig(selectedArchetype);
  const timelineLabel = getProfileTimelineLabel({
    ...phaseSettings,
    mode: phaseSettings.currentPhase,
    startDate: phaseSettings.startDate,
    showDate: phaseSettings.showDate
  });
  const userId = getActiveUsername() || 'guest';
  const summary = typeof window.getGamificationSummary === 'function'
    ? window.getGamificationSummary(userId)
    : (typeof window.getGamificationState === 'function' ? window.getGamificationState(userId) : null);

  container.innerHTML = `
    <section class="panel profile-section" aria-labelledby="profileAthleteInfoHeading">
      <h3 id="profileAthleteInfoHeading">Athlete Info</h3>
      <div class="profile-field-grid">
        <label>Athlete archetype
          <select id="profileTabAthleteArchetype" disabled>
            ${renderAthleteArchetypeOptions(selectedArchetype)}
          </select>
        </label>
        <label>Name<input id="profileTabAthleteName" type="text" value="${escapeHtmlAttribute(formatProfileValue(athleteInfo.name, ''))}" disabled></label>
        <label>Current Weight<input id="profileTabCurrentWeight" type="number" min="0" step="0.1" value="${escapeHtmlAttribute(formatProfileValue(athleteInfo.currentWeight, ''))}" disabled></label>
        <label>Height<input id="profileTabHeight" type="text" value="${escapeHtmlAttribute(formatProfileValue(athleteInfo.height, ''))}" disabled></label>
        <label>Division / Class<input id="profileTabDivision" type="text" value="${escapeHtmlAttribute(formatProfileValue(athleteInfo.divisionClass, ''))}" disabled></label>
      </div>
      <p class="profile-archetype-current">Current archetype: <strong>${escapeHtml(selectedArchetypeConfig.label)}</strong> — ${escapeHtml(selectedArchetypeConfig.shortDescription)}</p>
      <ul class="profile-archetype-descriptions">${renderAthleteArchetypeDescriptionList()}</ul>
    </section>
    <section class="panel profile-section" aria-labelledby="profilePhaseHeading">
      <h3 id="profilePhaseHeading">Phase / Prep Settings</h3>
      <div class="profile-field-grid">
        <label>Timeline label<input id="profileTabTimelineLabel" type="text" value="${escapeHtmlAttribute(formatProfileValue(timelineLabel, 'Improvement Season Week 1'))}" disabled></label>
        <label>Current phase
          <select id="profileTabCurrentPhase" disabled>
            <option value="improvement" ${selectedPhase === 'improvement' ? 'selected' : ''}>Improvement Season</option>
            <option value="mini_cut" ${selectedPhase === 'mini_cut' ? 'selected' : ''}>Mini Cut</option>
            <option value="contest_prep" ${selectedPhase === 'contest_prep' ? 'selected' : ''}>Contest Prep</option>
            <option value="peak_week" ${selectedPhase === 'peak_week' ? 'selected' : ''}>Peak Week</option>
            <option value="show_day" ${selectedPhase === 'show_day' ? 'selected' : ''}>Show Day</option>
            <option value="post_show" ${selectedPhase === 'post_show' ? 'selected' : ''}>Post-Show</option>
          </select>
        </label>
        <label>Phase start date<input id="profileTabStartDate" type="date" value="${escapeHtmlAttribute(formatProfileValue(phaseSettings.startDate, ''))}" disabled></label>
        <label>Show date<input id="profileTabShowDate" type="date" value="${escapeHtmlAttribute(formatProfileValue(phaseSettings.showDate, ''))}" disabled></label>
        <label>Target stage weight<input id="profileTabTargetStageWeight" type="number" min="0" step="0.1" value="${escapeHtmlAttribute(formatProfileValue(phaseSettings.targetStageWeight, ''))}" disabled></label>
        <label>Check-in day
          <select id="profileTabCheckInDay" disabled>
            ${['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map(day => `<option value="${day}" ${selectedCheckInDay === day ? 'selected' : ''}>${day}</option>`).join('')}
          </select>
        </label>
        <label>Cardio baseline<input id="profileTabCardioBaseline" type="text" value="${escapeHtmlAttribute(formatProfileValue(phaseSettings.cardioBaseline, ''))}" disabled></label>
        <label>Posing frequency<input id="profileTabPosingFrequency" type="text" value="${escapeHtmlAttribute(formatProfileValue(phaseSettings.posingFrequency, ''))}" disabled></label>
      </div>
    </section>
    <section class="panel profile-section" aria-labelledby="profileGoalsHeading">
      <h3 id="profileGoalsHeading">Goals / Targets</h3>
      <div class="profile-field-grid">
        <label>Macro targets<input id="profileTabMacroTargets" type="text" value="${escapeHtmlAttribute(formatProfileValue(goals.macroTargets, ''))}" disabled></label>
        <label>Steps target<input id="profileTabStepsTarget" type="number" min="0" step="100" value="${escapeHtmlAttribute(formatProfileValue(goals.stepsTarget, ''))}" disabled></label>
        <label>Cardio target<input id="profileTabCardioTarget" type="text" value="${escapeHtmlAttribute(formatProfileValue(goals.cardioTarget, ''))}" disabled></label>
        <label>Sleep target<input id="profileTabSleepTarget" type="number" min="0" step="0.5" value="${escapeHtmlAttribute(formatProfileValue(goals.sleepTarget, ''))}" disabled></label>
      </div>
    </section>
    <section class="panel profile-section" aria-labelledby="profileGamificationHeading">
      <h3 id="profileGamificationHeading">Gamification Summary</h3>
      <div class="profile-summary-grid">
        <div><span>Level</span><strong>${formatProfileValue(summary?.level)}</strong></div>
        <div><span>XP</span><strong>${formatProfileValue(summary?.totalXp)}</strong></div>
        <div><span>Current Streak</span><strong>${formatProfileValue(summary?.streak)}</strong></div>
        <div><span>Badges Unlocked</span><strong>${formatProfileValue(Array.isArray(summary?.badges) ? summary.badges.length : summary?.badgeCount)}</strong></div>
      </div>
    </section>
    <section class="panel profile-section" aria-labelledby="profileSeasonArchiveHeading">
      <h3 id="profileSeasonArchiveHeading">Season Archive</h3>
      ${renderSeasonArchiveMarkup({ phaseSettings, userId })}
    </section>
    <section class="panel profile-section" aria-labelledby="profileSettingsShortcutsHeading">
      <h3 id="profileSettingsShortcutsHeading">App Settings shortcuts</h3>
      <div class="profile-edit-actions">
        <button type="button" id="profileEditButton">Edit Profile Hub</button>
        <button type="button" id="profileSaveButton" style="display:none;">Save</button>
        <button type="button" id="profileCancelButton" class="secondary" style="display:none;">Cancel</button>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" class="secondary" onclick="showTab('settingsTab')">Open Settings</button>
        <button type="button" class="secondary" onclick="showTab('macroTab')">Open Macro Targets</button>
        <button type="button" class="secondary" onclick="showTab('checkInTab')">Open Check-In</button>
      </div>
    </section>
  `;
  bindProfileTabEditing(container);
}

function bindProfileTabEditing(container) {
  const editButton = container.querySelector('#profileEditButton');
  const saveButton = container.querySelector('#profileSaveButton');
  const cancelButton = container.querySelector('#profileCancelButton');
  if (!editButton || !saveButton || !cancelButton) return;

  const editableFields = Array.from(container.querySelectorAll(
    '#profileTabAthleteArchetype, #profileTabAthleteName, #profileTabCurrentWeight, #profileTabHeight, #profileTabDivision, #profileTabCurrentPhase, #profileTabStartDate, #profileTabShowDate, #profileTabTargetStageWeight, #profileTabCheckInDay, #profileTabCardioBaseline, #profileTabPosingFrequency, #profileTabMacroTargets, #profileTabStepsTarget, #profileTabCardioTarget, #profileTabSleepTarget'
  ));

  const setEditingState = (isEditing) => {
    editableFields.forEach((field) => {
      field.disabled = !isEditing;
    });
    editButton.style.display = isEditing ? 'none' : 'inline-flex';
    saveButton.style.display = isEditing ? 'inline-flex' : 'none';
    cancelButton.style.display = isEditing ? 'inline-flex' : 'none';
  };

  editButton.addEventListener('click', () => setEditingState(true));
  cancelButton.addEventListener('click', () => renderProfileTab());
  saveButton.addEventListener('click', () => {
    const currentSettings = getHydratedSettingsSnapshot();
    const nextProfile = {
      athleteArchetype: normalizeAthleteArchetype(container.querySelector('#profileTabAthleteArchetype')?.value),
      athleteInfo: {
        name: container.querySelector('#profileTabAthleteName')?.value?.trim() || '',
        currentWeight: toNumberOrNull(container.querySelector('#profileTabCurrentWeight')?.value),
        height: container.querySelector('#profileTabHeight')?.value?.trim() || '',
        divisionClass: container.querySelector('#profileTabDivision')?.value?.trim() || ''
      },
      phaseSettings: {
        currentPhase: container.querySelector('#profileTabCurrentPhase')?.value || 'improvement',
        startDate: container.querySelector('#profileTabStartDate')?.value || null,
        showDate: container.querySelector('#profileTabShowDate')?.value || null,
        targetStageWeight: toNumberOrNull(container.querySelector('#profileTabTargetStageWeight')?.value),
        checkInDay: container.querySelector('#profileTabCheckInDay')?.value || 'Sunday',
        cardioBaseline: container.querySelector('#profileTabCardioBaseline')?.value?.trim() || '',
        posingFrequency: container.querySelector('#profileTabPosingFrequency')?.value?.trim() || ''
      },
      goals: {
        macroTargets: container.querySelector('#profileTabMacroTargets')?.value?.trim() || '',
        stepsTarget: toNumberOrNull(container.querySelector('#profileTabStepsTarget')?.value),
        cardioTarget: container.querySelector('#profileTabCardioTarget')?.value?.trim() || '',
        sleepTarget: toNumberOrNull(container.querySelector('#profileTabSleepTarget')?.value)
      }
    };

    const mergedSettings = {
      ...currentSettings,
      profile: {
        ...(currentSettings.profile || {}),
        ...nextProfile
      }
    };

    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(getSettingsStorageKey(), JSON.stringify(mergedSettings));
    }
    syncProfilePhaseSettings(mergedSettings.profile);
    applySettingsToUI(mergedSettings);
    renderProfileTab();
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('traininglog:settings-saved', { detail: mergedSettings }));
    }
    if (typeof showToast === 'function') showToast('Profile hub saved');
  });
}

function bindLogoutAction(container = document) {
  const logoutBtn = container.querySelector('#logoutBtn');
  if (!logoutBtn) return;
  logoutBtn.addEventListener('click', () => {
    if (typeof window.logout === 'function') {
      window.logout();
      return;
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('fitnessAppUser');
      localStorage.removeItem('currentUser');
      localStorage.removeItem('username');
    }
    if (typeof showToast === 'function') showToast('Logged out');
  });
}

// Apple App Store Guideline 5.1.1(v): account deletion must be in-app and
// self-service, not "email us to delete your account". Two confirmation
// steps (a plain warning, then typing DELETE) match this app's existing
// destructive-action convention (native confirm()/prompt(), see the
// "Delete template"/"Delete this entire workout" flows) rather than
// introducing new modal UI for a single button.
async function deleteAccountFlow(button) {
  // Apple 5.1.1(v): App Store subscribers must be told that deleting the
  // account doesn't stop Apple billing them — only Apple can cancel it.
  const appleBilled = window.currentSubSource === 'apple'
    || !!window.pocketCoachPayments?.usesAppleIAP?.();
  const warned = confirm(
    'Delete your account? This permanently removes your workouts, programs, macros, logs, and any coach/client links. This cannot be undone.'
    + (appleBilled
      ? '\n\nIf you subscribed through the App Store, deleting your account does not cancel that subscription. Cancel it first in Settings → your name → Subscriptions.'
      : '')
  );
  if (!warned) return;

  const typed = prompt('Type DELETE to confirm.');
  if (typed === null) return; // cancelled
  if (typed.trim().toUpperCase() !== 'DELETE') {
    if (typeof showToast === 'function') showToast('Account not deleted — confirmation text did not match.');
    return;
  }

  const authHeaders = getAuthHeaders();
  if (!authHeaders.Authorization) {
    if (typeof showToast === 'function') showToast('Sign in again before deleting your account.');
    return;
  }

  const originalLabel = button.textContent;
  button.disabled = true;
  button.textContent = 'Deleting…';

  try {
    // Apple requires that deleting an account also revokes Sign in with
    // Apple. Must run before the server deletes the Firebase user.
    if (window.AppleSignIn?.revokeBeforeDelete) await window.AppleSignIn.revokeBeforeDelete();
    const res = await fetchWithTimeout(`${ensureServerUrl()}/account`, {
      method: 'DELETE',
      headers: authHeaders
    }, 15000);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success === false) {
      throw new Error(data?.error?.message || `HTTP ${res.status}`);
    }
    if (typeof showToast === 'function') showToast('Account deleted.');
    // The account is already gone server-side. Remove its data from this
    // device too (logout() alone only drops the session keys), then log out,
    // which signs out of Firebase and reloads.
    if (typeof window.clearLocalAccountData === 'function') {
      await window.clearLocalAccountData(getActiveUsername());
    }
    if (typeof window.logout === 'function') {
      window.logout();
    } else {
      location.reload();
    }
  } catch (error) {
    console.error('[Settings:DeleteAccount] failed', error);
    if (typeof showToast === 'function') showToast('Could not delete account. Please try again.');
    button.disabled = false;
    button.textContent = originalLabel;
  }
}

function bindDeleteAccountAction(container = document) {
  const deleteBtn = container.querySelector('#deleteAccountBtn');
  if (!deleteBtn || deleteBtn.dataset.bound === 'true') return;
  deleteBtn.dataset.bound = 'true';
  deleteBtn.addEventListener('click', () => deleteAccountFlow(deleteBtn));
}

function getActivitySyncElements(container = document) {
  return {
    statusEl: container.querySelector('#activitySyncStatus'),
    summaryEl: container.querySelector('#activitySyncActivitySummary'),
    connectBtn: container.querySelector('#activitySyncConnectButton'),
    disconnectBtn: container.querySelector('#activitySyncDisconnectButton')
  };
}

async function loadTodayActivitySyncActivity(container) {
  const { summaryEl } = getActivitySyncElements(container);
  if (!summaryEl) return;
  try {
    // Routed through the shared bridge (src/js/activity-sync-bridge.js) so this
    // reuses the one fetch that also feeds the Home step ring/mission state,
    // instead of hitting the API a second time with its own request.
    const a = typeof window.activitySyncBridge?.fetchAndApplyTodayActivity === 'function'
      ? await window.activitySyncBridge.fetchAndApplyTodayActivity({ force: true })
      : null;
    if (!a) {
      summaryEl.style.display = 'none';
      return;
    }
    summaryEl.textContent = `Today: ${Number(a.steps || 0).toLocaleString()} steps · ${Number(a.distanceKm || 0).toFixed(1)} km · ${a.activeMinutes || 0} active min`;
    summaryEl.style.display = 'block';
  } catch (error) {
    console.warn('[Settings:ActivitySync] activity fetch failed', error);
    summaryEl.style.display = 'none';
  }
}

async function refreshActivitySyncStatus(container = document) {
  const { statusEl, summaryEl, connectBtn, disconnectBtn } = getActivitySyncElements(container);
  if (!statusEl) return;
  if (typeof getAuthHeaders !== 'function' || typeof ensureServerUrl !== 'function' || typeof fetchWithTimeout !== 'function') return;

  const authHeaders = getAuthHeaders();
  if (!authHeaders.Authorization) {
    statusEl.textContent = 'Sign in to connect a device.';
    if (connectBtn) connectBtn.style.display = 'none';
    if (disconnectBtn) disconnectBtn.style.display = 'none';
    if (summaryEl) summaryEl.style.display = 'none';
    return;
  }

  try {
    const res = await fetchWithTimeout(`${ensureServerUrl()}/api/activity-sync/status`, { headers: authHeaders }, 8000);
    const data = await res.json();
    if (!res.ok || !data.success) {
      statusEl.textContent = data?.error?.code === 'activity_sync.disabled'
        ? 'Activity Sync is not available yet.'
        : 'Could not check Activity Sync connection.';
      if (connectBtn) connectBtn.style.display = 'none';
      if (disconnectBtn) disconnectBtn.style.display = 'none';
      return;
    }

    if (data.connected) {
      // Connected before heart rate/HRV were added: one reconnect grants them.
      if (data.needsReconnect) {
        statusEl.textContent = 'Connected. Reconnect once to also sync resting heart rate and HRV.';
        if (connectBtn) {
          connectBtn.textContent = 'Reconnect';
          connectBtn.style.display = 'inline-flex';
        }
      } else {
        statusEl.textContent = 'Connected: steps, workouts, sleep, calories burned, resting heart rate and HRV. Synced values replace manual entries.';
        if (connectBtn) connectBtn.style.display = 'none';
      }
      if (disconnectBtn) disconnectBtn.style.display = 'inline-flex';
      loadTodayActivitySyncActivity(container);
    } else {
      statusEl.textContent = 'Not connected';
      if (summaryEl) summaryEl.style.display = 'none';
      if (connectBtn) {
        connectBtn.textContent = 'Connect Device';
        connectBtn.style.display = 'inline-flex';
      }
      if (disconnectBtn) disconnectBtn.style.display = 'none';
    }
  } catch (error) {
    console.warn('[Settings:ActivitySync] status check failed', error);
    statusEl.textContent = 'Could not check Activity Sync connection.';
  }
}

// Apple Health (iPhone only, src/js/apple-health.js). Reads happen on the
// phone; the Activity sync section below is the Google Health connection.
function renderAppleHealthSection(container = document) {
  const section = container.querySelector('#appleHealthSection');
  const ah = window.AppleHealth;
  if (!section) return;
  if (!ah || !ah.isAvailable()) { section.hidden = true; return; }
  section.hidden = false;
  const connected = ah.isConnected();
  const status = container.querySelector('#appleHealthStatus');
  if (status) status.textContent = connected ? 'Connected' : 'Not connected';
  const connectBtn = container.querySelector('#appleHealthConnectButton');
  const openBtn = container.querySelector('#appleHealthOpenButton');
  const offBtn = container.querySelector('#appleHealthDisconnectButton');
  if (connectBtn) connectBtn.hidden = connected;
  if (openBtn) openBtn.hidden = !connected;
  if (offBtn) offBtn.hidden = !connected;
}

function bindAppleHealthControls(container = document) {
  const section = container.querySelector('#appleHealthSection');
  if (!section || section.dataset.bound === 'true') { renderAppleHealthSection(container); return; }
  section.dataset.bound = 'true';
  container.querySelector('#appleHealthConnectButton')?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    const ok = await window.AppleHealth?.connect?.();
    e.currentTarget.disabled = false;
    if (typeof showToast === 'function') {
      showToast(ok ? 'Apple Health connected' : 'Could not connect Apple Health', ok ? 'success' : 'error');
    }
    renderAppleHealthSection(container);
  });
  // iOS only shows the permission sheet once; after that, Health owns it.
  container.querySelector('#appleHealthOpenButton')?.addEventListener('click', () => window.AppleHealth?.openHealthApp?.());
  container.querySelector('#appleHealthDisconnectButton')?.addEventListener('click', () => {
    window.AppleHealth?.disconnect?.();
    if (typeof showToast === 'function') showToast('Apple Health sync stopped. To remove access, use the Health app.');
    renderAppleHealthSection(container);
  });
  renderAppleHealthSection(container);
}

function bindActivitySyncControls(container = document) {
  const { connectBtn, disconnectBtn } = getActivitySyncElements(container);

  if (connectBtn && connectBtn.dataset.bound !== 'true') {
    connectBtn.dataset.bound = 'true';
    connectBtn.addEventListener('click', async () => {
      const authHeaders = getAuthHeaders();
      if (!authHeaders.Authorization) {
        if (typeof showToast === 'function') showToast('Please sign in first');
        return;
      }
      connectBtn.disabled = true;
      try {
        const res = await fetchWithTimeout(`${ensureServerUrl()}/api/activity-sync/connect`, { headers: authHeaders }, 8000);
        const data = await res.json();
        if (!res.ok || !data.success || !data.url) throw new Error(data?.error?.message || 'Could not start Activity Sync connection');
        window.location.href = data.url;
      } catch (error) {
        console.error('[Settings:ActivitySync] connect failed', error);
        if (typeof showToast === 'function') showToast('Could not connect device');
        connectBtn.disabled = false;
      }
    });
  }

  if (disconnectBtn && disconnectBtn.dataset.bound !== 'true') {
    disconnectBtn.dataset.bound = 'true';
    disconnectBtn.addEventListener('click', async () => {
      const authHeaders = getAuthHeaders();
      disconnectBtn.disabled = true;
      try {
        const res = await fetchWithTimeout(`${ensureServerUrl()}/api/activity-sync/disconnect`, { method: 'POST', headers: authHeaders }, 8000);
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error('Disconnect failed');
        if (typeof showToast === 'function') showToast('Activity Sync disconnected');
        window.activitySyncBridge?.resetConnectionState?.();
        refreshActivitySyncStatus(container);
      } catch (error) {
        console.error('[Settings:ActivitySync] disconnect failed', error);
        if (typeof showToast === 'function') showToast('Could not disconnect Activity Sync');
      } finally {
        disconnectBtn.disabled = false;
      }
    });
  }

  refreshActivitySyncStatus(container);
  bindAppleHealthControls(container);
}

// The Activity Sync OAuth callback redirects the browser back with ?activitySync=connected|error.
function handleActivitySyncOAuthRedirect() {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams(window.location.search);
  const status = params.get('activitySync');
  if (!status) return;

  params.delete('activitySync');
  const query = params.toString();
  window.history.replaceState({}, '', window.location.pathname + (query ? `?${query}` : '') + window.location.hash);

  if (typeof showToast === 'function') {
    showToast(status === 'connected' ? 'Activity Sync connected' : 'Activity Sync connection failed — please try again');
  }

  // Bypass the bridge's throttle so a fresh connection shows real data
  // immediately, instead of waiting up to 2 minutes for the next auto-sync.
  if (status === 'connected') {
    window.activitySyncBridge?.fetchAndApplyTodayActivity?.({ force: true });
    window.activitySyncBridge?.fetchAndApplyTodaySleep?.({ force: true });
    window.activitySyncBridge?.fetchAndApplyCardio?.({ force: true });
    window.activitySyncBridge?.fetchAndApplyHistory?.({ force: true });
    window.activitySyncBridge?.fetchAndApplyRecovery?.({ force: true });
    window.activitySyncBridge?.fetchAndApplyBody?.({ force: true });
  }
}

function bindReminderToggle(container = document) {
  const reminderEnabledField = container.querySelector('#streakReminderEnabled');
  const reminderTimeField = container.querySelector('#streakReminderTime');
  if (!reminderEnabledField || !reminderTimeField) return;

  reminderEnabledField.addEventListener('change', () => {
    reminderTimeField.disabled = !reminderEnabledField.checked;
  });
}

function toNumberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const asNumber = Number(value);
  return Number.isFinite(asNumber) ? asNumber : null;
}

function getPhaseSetupApi() {
  if (typeof window === 'undefined' || !window.prepModeApi) return null;
  const api = window.prepModeApi;
  if (typeof api.getCurrentPhaseState !== 'function' || typeof api.saveCurrentPhaseState !== 'function') return null;
  return api;
}

function getProfileTimelineLabel(state, referenceDate = (globalThis.AppTime?.today() || new Date().toISOString().slice(0, 10))) {
  if (!window.prepModeApi) return 'Improvement Season Week 1';
  const mode = String(state?.mode || state?.currentPhase || 'improvement').toLowerCase().replace(/\s+/g, '_');
  const payload = { ...(state || {}), referenceDate };
  if (mode === 'post_show') return window.prepModeApi.getPostShowLabel?.(payload) || 'Post-Show Week 1';
  if (mode === 'contest_prep' || mode === 'peak_week' || mode === 'show_day') {
    return window.prepModeApi.getPrepWeekLabel?.(payload) || 'Contest Prep Week 1';
  }
  if (mode === 'mini_cut') return window.prepModeApi.getImprovementSeasonLabel?.(payload) || 'Mini Cut Week 1';
  return window.prepModeApi.getImprovementSeasonLabel?.(payload) || 'Improvement Season Week 1';
}

function setFieldValue(container, selector, value) {
  const el = container.querySelector(selector);
  if (!el) return;
  el.value = value ?? '';
}

function updatePhaseSetupConditionalFields(container, mode) {
  const contestFields = container.querySelector('#contestPrepFields');
  const improvementFields = container.querySelector('#improvementFields');
  const miniCutFields = container.querySelector('#miniCutFields');
  const contestLikeMode = mode === 'contest_prep' || mode === 'peak_week' || mode === 'show_day' || mode === 'post_show';

  if (contestFields) contestFields.style.display = contestLikeMode ? 'block' : 'none';
  if (improvementFields) improvementFields.style.display = mode === 'improvement' ? 'block' : 'none';
  if (miniCutFields) miniCutFields.style.display = mode === 'mini_cut' ? 'block' : 'none';
}

function renderPhaseSetupSummary(container, state) {
  const summary = container.querySelector('#athleteSetupSummary');
  const cta = container.querySelector('#phaseSetupCta');
  if (!summary || !cta) return;

  if (!state || !state.mode) {
    summary.textContent = 'Set up prep mode details for phase-aware tracking.';
    cta.textContent = 'Set Up Prep Mode';
    return;
  }

  const athleteName = state.athleteName || 'Athlete';
  const modeLabel = (window.prepModeApi && typeof window.prepModeApi.getCurrentPhaseLabel === 'function')
    ? window.prepModeApi.getCurrentPhaseLabel(state)
    : state.mode;
  const timelineLabel = getProfileTimelineLabel(state);
  summary.textContent = `${athleteName}: ${modeLabel} · ${timelineLabel}`;
  cta.textContent = 'Edit Phase Setup';
}

function hydratePhaseSetupForm(container, state) {
  const form = container.querySelector('#athleteSetupForm');
  if (!form) return;

  const mode = state?.mode || 'improvement';
  setFieldValue(form, '#athleteName', state?.athleteName || '');
  setFieldValue(form, '#phaseMode', mode);

  setFieldValue(form, '#prepShowDate', state?.showDate || '');
  setFieldValue(form, '#prepDivision', state?.division || '');
  setFieldValue(form, '#prepCurrentWeight', state?.currentWeight ?? '');
  setFieldValue(form, '#prepStageWeight', state?.targetStageWeight ?? '');
  setFieldValue(form, '#prepCheckInDay', state?.checkInDay || 'Sunday');
  setFieldValue(form, '#prepCardioBaseline', state?.cardioBaseline || '');
  setFieldValue(form, '#prepPosingFrequency', state?.posingFrequency || '');

  setFieldValue(form, '#improvementStartDate', state?.startDate || '');
  setFieldValue(form, '#weightGoalDirection', state?.weightGoalDirection || '');

  setFieldValue(form, '#miniCutStartDate', state?.startDate || '');
  setFieldValue(form, '#miniCutRateLoss', state?.targetRateOfLoss ?? '');

  updatePhaseSetupConditionalFields(container, mode);
}

function bindPhaseSetup(container = document) {
  const form = container.querySelector('#athleteSetupForm');
  const cta = container.querySelector('#phaseSetupCta');
  const phaseMode = container.querySelector('#phaseMode');
  if (!form || !cta || !phaseMode) return;

  const phaseApi = getPhaseSetupApi();
  if (!phaseApi) {
    cta.disabled = true;
    cta.title = 'Prep mode API is unavailable in this environment.';
    return;
  }

  let state = phaseApi.getCurrentPhaseState?.() || phaseApi.initializeDefaultPhaseState?.() || null;
  renderPhaseSetupSummary(container, state);
  hydratePhaseSetupForm(container, state);

  cta.addEventListener('click', () => {
    const isHidden = form.style.display === 'none';
    form.style.display = isHidden ? 'block' : 'none';
  });

  phaseMode.addEventListener('change', () => {
    updatePhaseSetupConditionalFields(container, phaseMode.value || 'improvement');
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();

    const mode = phaseMode.value || 'improvement';
    const usesShowTimeline = mode === 'contest_prep' || mode === 'peak_week' || mode === 'show_day' || mode === 'post_show';
    const startDate = mode === 'mini_cut'
      ? form.querySelector('#miniCutStartDate')?.value
      : form.querySelector('#improvementStartDate')?.value;

    const payload = {
      ...state,
      athleteName: form.querySelector('#athleteName')?.value?.trim() || '',
      mode,
      startDate: startDate || null,
      showDate: usesShowTimeline ? form.querySelector('#prepShowDate')?.value || null : null,
      division: usesShowTimeline ? form.querySelector('#prepDivision')?.value?.trim() || '' : '',
      currentWeight: usesShowTimeline ? toNumberOrNull(form.querySelector('#prepCurrentWeight')?.value) : null,
      targetStageWeight: usesShowTimeline ? toNumberOrNull(form.querySelector('#prepStageWeight')?.value) : null,
      checkInDay: usesShowTimeline ? form.querySelector('#prepCheckInDay')?.value || 'Sunday' : 'Sunday',
      cardioBaseline: usesShowTimeline ? form.querySelector('#prepCardioBaseline')?.value?.trim() || '' : '',
      posingFrequency: usesShowTimeline ? form.querySelector('#prepPosingFrequency')?.value?.trim() || '' : '',
      weightGoalDirection: mode === 'improvement' ? form.querySelector('#weightGoalDirection')?.value || '' : '',
      targetRateOfLoss: mode === 'mini_cut' ? toNumberOrNull(form.querySelector('#miniCutRateLoss')?.value) : null
    };

    state = phaseApi.saveCurrentPhaseState?.(null, payload) || payload;
    renderPhaseSetupSummary(container, state);
    form.style.display = 'none';

    if (typeof showToast === 'function') {
      showToast('Athlete setup saved');
    }
  });
}

// ── Settings pages ──────────────────────────────────────────────
// The Settings home is the profile pod + tiles (settings-hero.js). Each tile
// opens one page from settings.html; while a page is open, #settingsTab gets
// `st-detail-open` and CSS hides the home.

const TRAINING_MODE_DESCRIPTIONS = {
  bodybuilding: 'Shows the posing tracker, contest prep timeline and physique tools.',
  powerlifting: 'Shows the plate calculator, 1RM tracker and meet prep timeline.',
  athlete: 'Hybrid: CrossFit WODs with benchmarks & PRs, HYROX race prep and simulations, timed circuits.'
};

let pendingSettingsPage = null;

function refreshTrainingModeDescription() {
  const mode = typeof getTrainingMode === 'function' ? getTrainingMode() : 'bodybuilding';
  if (typeof applyTrainingModeClasses === 'function') applyTrainingModeClasses(mode);
  const desc = document.getElementById('modeDescription');
  if (desc) desc.textContent = TRAINING_MODE_DESCRIPTIONS[mode] || '';
}

function getPlanLabel() {
  const plan = window.currentUserPlan || 'free';
  return plan === 'coach' ? 'Coach' : plan === 'pro' ? 'Pro' : 'Free';
}

// Fill the values that live outside the settings form (plan, logbook,
// pause modes, custom exercise count) each time a page opens.
function refreshSettingsPageValues(container = document) {
  const planLabel = container.querySelector('#stPlanLabel');
  if (planLabel) planLabel.textContent = getPlanLabel();

  const user = getActiveUsername();
  const logbookVal = container.querySelector('#stLogbookVal');
  if (logbookVal && window.LogbookCover && user) {
    const cover = window.LogbookCover.getCover(user);
    const bg = window.LogbookCover.colorById(cover.color).bg;
    logbookVal.innerHTML = `${escapeHtml(cover.displayName || '')} <span class="lb-dot" style="background:${escapeHtmlAttribute(bg)}"></span>`;
  }

  const vacation = container.querySelector('#stVacationMode');
  if (vacation && typeof window.getVacationMode === 'function') vacation.checked = !!window.getVacationMode().active;
  const sick = container.querySelector('#stSickMode');
  if (sick && typeof window.getSickMode === 'function') sick.checked = !!window.getSickMode().active;

  const countEl = container.querySelector('#stCustomExerciseCount');
  if (countEl && typeof window.loadCustomExercises === 'function') {
    const count = window.loadCustomExercises(user).length;
    countEl.textContent = count ? String(count) : '';
  }
}

// Account → Time zone: the zone the app's clock is on and the time there.
function renderTimeZoneRow(root = document) {
  const el = root.querySelector('#stTimeZoneLabel');
  const T = window.AppTime;
  if (!el || !T) return;
  el.textContent = `${T.zoneLabel()} · ${T.formatTime()}`;
  el.title = T.zone() || '';
}
window.addEventListener('apptime:change', () => renderTimeZoneRow());

function openSettingsPage(key) {
  const container = document.getElementById('settingsFormContainer');
  const tab = document.getElementById('settingsTab');
  if (!container || !tab) return;
  // settings.html loads async on first open; open the page once it lands.
  if (container.dataset.loaded !== 'true') {
    pendingSettingsPage = key;
    injectSettingsMarkup();
    return;
  }
  const page = container.querySelector(`.st-page[data-st-page="${key}"]`);
  if (!page) return;
  container.querySelectorAll('.st-page').forEach((p) => { p.hidden = p !== page; });
  tab.classList.add('st-detail-open');
  refreshSettingsPageValues(container);

  if (key === 'training') {
    refreshTrainingModeDescription();
    if (typeof renderArchetypeProfileCard === 'function') renderArchetypeProfileCard();
  } else if (key === 'profile') {
    renderProfileGamificationSummary(container);
    const user = getActiveUsername();
    if (user) window.renderGamificationUI?.(user);
    window.renderChallenges?.();
  } else if (key === 'reminders') {
    window.renderRemindersPanel?.();
    window.renderEmailPrefs?.();
  } else if (key === 'account') {
    renderTimeZoneRow(container);
    window.renderSubscriptionPanel?.();
    window.loadReferralPanel?.();
    window.renderCoachCodePanel?.();
  } else if (key === 'devices') {
    refreshActivitySyncStatus(container);
    window.calendarSync?.refreshStatus?.();
    window.calendarSync?.scheduleSync?.(); // picks up a feed this phone forgot
  }

  window.scrollTo?.(0, 0);
  const back = page.querySelector('[data-st-back]');
  if (back) back.focus({ preventScroll: true });
}

function closeSettingsPage() {
  const container = document.getElementById('settingsFormContainer');
  const tab = document.getElementById('settingsTab');
  if (tab) tab.classList.remove('st-detail-open');
  if (container) container.querySelectorAll('.st-page').forEach((p) => { p.hidden = true; });
  if (typeof window.renderSettingsHero === 'function') window.renderSettingsHero();
  window.scrollTo?.(0, 0);
}

let settingsSavedTimer = null;
function flashSettingsSaved() {
  const page = document.querySelector('#settingsFormContainer .st-page:not([hidden])');
  const mark = page?.querySelector('.st-saved');
  if (!mark) return;
  mark.textContent = 'Saved';
  mark.classList.add('is-on');
  clearTimeout(settingsSavedTimer);
  settingsSavedTimer = setTimeout(() => mark.classList.remove('is-on'), 1400);
}

// Every field in the settings form saves as soon as it changes. Text fields
// fire `change` on blur, so typing doesn't save on each keystroke.
function bindSettingsAutosave(form) {
  if (!form || form.dataset.autosave === 'true') return;
  form.dataset.autosave = 'true';
  form.addEventListener('change', (event) => {
    const target = event.target;
    if (!target) return;
    // composedPath() is fixed at dispatch, so this still works when a panel
    // (e.g. reminders) re-renders and detaches the input before we run.
    if (event.composedPath().some((node) => node.hasAttribute?.('data-no-autosave'))) return;
    // These have their own handlers and don't live in the saved settings.
    if (['aiConsentToggle', 'coachModeToggle', 'appModeSelect', 'gymPromptSetting'].includes(target.id)) return;
    saveSettings(null, { quiet: true });
  });
}

function bindSettingsPages(container) {
  if (!container || container.dataset.pagesBound === 'true') return;
  container.dataset.pagesBound = 'true';

  container.addEventListener('click', (event) => {
    const back = event.target.closest('[data-st-back]');
    if (back) {
      const parent = back.closest('.st-page')?.dataset.stParent;
      if (parent) openSettingsPage(parent); else closeSettingsPage();
      return;
    }
    const opener = event.target.closest('[data-st-open]');
    if (opener) { openSettingsPage(opener.dataset.stOpen); return; }
    if (event.target.closest('[data-profile-edit]')) { window.Profiles?.openEditor?.(); return; }
    if (event.target.closest('[data-logbook-edit]')) { window.openLogbookCoverEditor?.(); return; }
    if (event.target.closest('#stPlanRow')) {
      const plan = window.currentUserPlan || 'free';
      if (plan === 'free') window.openUpgradeModal?.();
      else window.openManageBilling?.();
      return;
    }
    // Mode buttons call setTrainingMode inline; refresh the text after it.
    if (event.target.closest('.mode-btn')) setTimeout(refreshTrainingModeDescription, 0);
  });

  const vacation = container.querySelector('#stVacationMode');
  if (vacation) {
    vacation.addEventListener('change', () => {
      window.setVacationMode?.(vacation.checked);
      if (typeof showToast === 'function') showToast(vacation.checked ? 'Vacation mode on. Your streak is paused.' : 'Vacation mode off');
    });
  }
  const sick = container.querySelector('#stSickMode');
  if (sick) {
    sick.addEventListener('change', () => {
      window.setSickMode?.(sick.checked);
      if (typeof showToast === 'function') showToast(sick.checked ? 'Sick mode on. Progression is paused.' : 'Sick mode off');
    });
  }
}

function injectSettingsMarkup() {
  const container = document.getElementById('settingsFormContainer');
  if (!container) {
    console.warn('[Settings:injectSettingsMarkup] Missing #settingsFormContainer container.');
    applySettingsToUI(hydrateProfileFromPhaseState({ ...getDefaultSettings(), ...readStoredSettings() }));
    return;
  }

  if (container.dataset.loaded === 'true' || container.dataset.loaded === 'loading') {
    applySettingsToUI(hydrateProfileFromPhaseState({ ...getDefaultSettings(), ...readStoredSettings() }));
    if (container.dataset.loaded === 'true') {
      bindActivitySyncControls(container);
      bindDeleteAccountAction(container);
      window.pocketCoachAIConsent?.bindSettings(container);
      closeSettingsPage();
    }
    return;
  }

  if (typeof fetch !== 'function') {
    console.warn('Fetch API is unavailable; rendering static settings form.');
    container.innerHTML = `<p class="form-error">${SETTINGS_LOAD_ERROR_MESSAGE}</p>`;
    applySettingsToUI({ ...getDefaultSettings(), ...readStoredSettings() });
    return;
  }

  container.dataset.loaded = 'loading';

  fetch('src/html/settings.html', { signal: AbortSignal.timeout(5000) })
    .then(response => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.text();
    })
    .then(html => {
      container.innerHTML = html;
      container.dataset.loaded = 'true';
      const form = container.querySelector('#settingsForm');
      if (form) {
        // Enter in a text field submits the form; save quietly like autosave.
        form.addEventListener('submit', (event) => saveSettings(event, { quiet: true }));
        bindSettingsAutosave(form);
      }
      bindSettingsPages(container);
      bindReminderToggle(container);
      bindLogoutAction(container);
      bindDeleteAccountAction(container);
      bindActivitySyncControls(container);
      window.pocketCoachAIConsent?.bindSettings(container);
      const hydrated = hydrateProfileFromPhaseState({ ...getDefaultSettings(), ...readStoredSettings() });
      applySettingsToUI(hydrated);
      const gymPromptSetting = container.querySelector('#gymPromptSetting');
      if (gymPromptSetting && typeof window.isGymPromptEnabled === 'function') {
        gymPromptSetting.checked = window.isGymPromptEnabled();
      }
      renderProfileGamificationSummary(container);
      if (typeof initSmartGoalForm === 'function') initSmartGoalForm();
      if (typeof initMuscleTargetsForm === 'function') initMuscleTargetsForm();
      if (typeof initCustomExerciseManager === 'function') initCustomExerciseManager();
      if (typeof applyTrainingModeClasses === 'function') applyTrainingModeClasses(localStorage.getItem('trainingMode') || 'bodybuilding');
      // Wire up appModeSelect and coachModeToggle here — settings.html is
      // fetched async so these elements don't exist at DOMContentLoaded.
      const appModeSel = container.querySelector('#appModeSelect');
      const coachToggle = container.querySelector('#coachModeToggle');

      if (appModeSel && typeof getCurrentAppMode === 'function') {
        appModeSel.value = getCurrentAppMode();
        appModeSel.addEventListener('change', (e) => {
          if (typeof setCurrentAppMode === 'function') setCurrentAppMode(e.target.value);
          if (typeof applyAppModeToNavigation === 'function') applyAppModeToNavigation();
          window.promptCoachUpgradeIfLocked?.();
          if (coachToggle) {
            coachToggle.checked = typeof isCoachModeEnabled === 'function' && isCoachModeEnabled();
            coachToggle.disabled = e.target.value !== 'both';
          }
        });
      }

      if (coachToggle && typeof isCoachModeEnabled === 'function') {
        coachToggle.checked = isCoachModeEnabled();
        coachToggle.disabled = getCurrentAppMode() !== 'both';
        coachToggle.addEventListener('change', (e) => {
          if (typeof setCoachModeEnabled === 'function') setCoachModeEnabled(e.target.checked);
          if (typeof applyAppModeToNavigation === 'function') applyAppModeToNavigation();
          coachToggle.disabled = getCurrentAppMode() !== 'both';
          const isEnabled = typeof isCoachModeEnabled === 'function' && isCoachModeEnabled();
          if (e.target.checked && !isEnabled && window.promptCoachUpgradeIfLocked?.()) {
            coachToggle.checked = false;
            return;
          }
          if (isEnabled) {
            if (typeof showTab === 'function') showTab('clientsTab');
          } else {
            const activeId = document.querySelector('.tab-content.active')?.id;
            if (activeId === 'clientsTab' || activeId === 'coachOpsTab') {
              if (typeof showTab === 'function') showTab('homeTab');
            }
          }
          if (typeof showToast === 'function') {
            showToast(isEnabled ? '🏆 Coach Mode enabled' : 'Coach Mode disabled');
          }
        });
      }

      if (pendingSettingsPage) {
        const key = pendingSettingsPage;
        pendingSettingsPage = null;
        openSettingsPage(key);
      }
    })
    .catch(error => {
      console.error('Failed to load settings page', error);
      container.innerHTML = `<p class="form-error">${SETTINGS_LOAD_ERROR_MESSAGE}</p>`;
      delete container.dataset.loaded;
    });
}

function initializeSettingsFeature() {
  injectSettingsMarkup();
  applySettingsToUI(hydrateProfileFromPhaseState({ ...getDefaultSettings(), ...readStoredSettings() }));
  renderProfileTab();
  handleActivitySyncOAuthRedirect();
}

document.addEventListener('DOMContentLoaded', initializeSettingsFeature);
window.addEventListener('traininglog:settings-saved', renderProfileTab);

window.initSettingsPage = injectSettingsMarkup;
window.openSettingsPage = openSettingsPage;
window.closeSettingsPage = closeSettingsPage;
window.saveSettings = saveSettings;
window.getStoredUserSettings = readStoredSettings;
window.getDefaultUserSettings = getDefaultSettings;
window.getAthleteArchetype = getAthleteArchetype;
window.setAthleteArchetype = setAthleteArchetype;
window.getArchetypeConfig = getArchetypeConfig;
window.getAthleteArchetypeConfigs = () => ATHLETE_ARCHETYPE_CONFIGS;
window.bindPhaseSetup = bindPhaseSetup;
window.renderProfileTab = renderProfileTab;
window.dispatchEvent(new CustomEvent('traininglog:settings-ready'));
