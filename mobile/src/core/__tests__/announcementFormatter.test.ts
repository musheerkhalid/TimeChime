import { formatAnnouncement, formatEnglish, formatHindi } from '../announcementFormatter';

describe('announcementFormatter', () => {
  test('formats English quarter-hour slots accurately', () => {
    expect(formatAnnouncement(new Date(2026, 0, 1, 9, 0, 0), 'en')).toBe("It's nine o'clock.");
    expect(formatAnnouncement(new Date(2026, 0, 1, 9, 15, 0), 'en')).toBe("It's nine fifteen.");
    expect(formatAnnouncement(new Date(2026, 0, 1, 9, 30, 0), 'en')).toBe("It's nine thirty.");
    expect(formatAnnouncement(new Date(2026, 0, 1, 9, 45, 0), 'en')).toBe("It's nine forty-five.");
    expect(formatAnnouncement(new Date(2026, 0, 1, 12, 0, 0), 'en')).toBe("It's twelve o'clock.");
    expect(formatAnnouncement(new Date(2026, 0, 1, 15, 0, 0), 'en')).toBe("It's three o'clock.");
    expect(formatAnnouncement(new Date(2026, 0, 1, 23, 45, 0), 'en')).toBe("It's eleven forty-five.");
    expect(formatAnnouncement(new Date(2026, 0, 1, 0, 0, 0), 'en')).toBe("It's twelve o'clock.");
  });

  test('enforces English phrasing rules across all 96 quarter-hour slots', () => {
    for (let h = 0; h < 24; h++) {
      for (const m of [0, 15, 30, 45]) {
        const text = formatEnglish(new Date(2026, 0, 1, h, m, 0));
        expect(text.startsWith("It's ")).toBe(true);
        expect(text).not.toContain('AM');
        expect(text).not.toContain('PM');
        expect(text).not.toContain('morning');
        expect(text).not.toContain('midnight');
        if (m === 0) {
          expect(text).toContain("o'clock");
        } else {
          expect(text).not.toContain("o'clock");
        }
      }
    }
  });

  test('formats Hindi time-of-day periods and special half-hour phrases', () => {
    // Morning (सुबह के)
    expect(formatHindi(new Date(2026, 0, 1, 9, 0, 0))).toBe('अभी सुबह के नौ बज रहे हैं।');
    expect(formatHindi(new Date(2026, 0, 1, 9, 15, 0))).toBe('अभी सुबह के सवा नौ बजे हैं।');
    expect(formatHindi(new Date(2026, 0, 1, 9, 30, 0))).toBe('अभी सुबह के साढ़े नौ बजे हैं।');
    expect(formatHindi(new Date(2026, 0, 1, 9, 45, 0))).toBe('अभी सुबह के पौने दस बजे हैं।');

    // Afternoon (दोपहर के), including डेढ़ (1:30) and ढाई (2:30)
    expect(formatHindi(new Date(2026, 0, 1, 12, 30, 0))).toBe('अभी दोपहर के साढ़े बारह बजे हैं।');
    expect(formatHindi(new Date(2026, 0, 1, 13, 30, 0))).toBe('अभी दोपहर के डेढ़ बजे हैं।');
    expect(formatHindi(new Date(2026, 0, 1, 14, 30, 0))).toBe('अभी दोपहर के ढाई बजे हैं।');

    // Evening (शाम के)
    expect(formatHindi(new Date(2026, 0, 1, 18, 15, 0))).toBe('अभी शाम के सवा छह बजे हैं।');

    // Night (रात के)
    expect(formatHindi(new Date(2026, 0, 1, 23, 45, 0))).toBe('अभी रात के पौने बारह बजे हैं।');
    expect(formatAnnouncement(new Date(2026, 0, 1, 0, 0, 0), 'hi')).toBe('अभी रात के बारह बज रहे हैं।');
  });
});
