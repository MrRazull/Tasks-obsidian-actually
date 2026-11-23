import { resetSettings, updateSettings } from '../../src/Config/Settings';
import { addCreationTimeMarker, formatCreationTime, isCreationTimeEnabled } from '../../src/Capture/TaskCreationTime';

describe('task creation time', () => {
    beforeEach(() => resetSettings());
    afterEach(() => resetSettings());

    it('formats the local hour and minute', () => {
        expect(formatCreationTime(new Date(2026, 10, 23, 9, 7))).toBe('🕒 09:07');
    });

    it('adds the marker before default task dates and keeps the anchor', () => {
        const line = '- [ ] Ship the release #work ➕ 2026-11-23 ^release-id';

        expect(addCreationTimeMarker(line, '🕒 09:07')).toBe(
            '- [ ] Ship the release #work 🕒 09:07 ➕ 2026-11-23 ^release-id',
        );
    });

    it('adds the marker before Dataview fields and keeps their separating spaces', () => {
        updateSettings({ taskFormat: 'dataview' });
        const line = '- [ ] Ship the release #work  [created:: 2026-11-23] ^release-id';

        expect(addCreationTimeMarker(line, '🕒 09:07')).toBe(
            '- [ ] Ship the release #work 🕒 09:07  [created:: 2026-11-23] ^release-id',
        );
    });

    it('does not duplicate an existing marker', () => {
        const line = '- [ ] Ship the release 🕒 09:07 ➕ 2026-11-23';

        expect(addCreationTimeMarker(line, '🕒 09:08')).toBe(line);
    });

    it('requires the time option and follows the effective note-level created-date preference', () => {
        expect(isCreationTimeEnabled(false, true, undefined)).toBe(false);
        expect(isCreationTimeEnabled(true, true, undefined)).toBe(true);
        expect(isCreationTimeEnabled(true, false, { 'tasks-created-date': 'enable' })).toBe(true);
        expect(isCreationTimeEnabled(true, true, { 'tasks-created-date': 'disable' })).toBe(false);
    });
});
