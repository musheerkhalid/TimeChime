const ENGLISH_HOUR_WORDS = [
  'twelve',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
] as const;

const HINDI_HOUR_WORDS = [
  'बारह',
  'एक',
  'दो',
  'तीन',
  'चार',
  'पांच',
  'छह',
  'सात',
  'आठ',
  'नौ',
  'दस',
  'ग्यारह',
] as const;

const NUMBERS_TO_WORDS = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
  'twenty', 'twenty-one', 'twenty-two', 'twenty-three', 'twenty-four', 'twenty-five',
  'twenty-six', 'twenty-seven', 'twenty-eight', 'twenty-nine',
  'thirty', 'thirty-one', 'thirty-two', 'thirty-three', 'thirty-four', 'thirty-five',
  'thirty-six', 'thirty-seven', 'thirty-eight', 'thirty-nine',
  'forty', 'forty-one', 'forty-two', 'forty-three', 'forty-four', 'forty-five',
  'forty-six', 'forty-seven', 'forty-eight', 'forty-nine',
  'fifty', 'fifty-one', 'fifty-two', 'fifty-three', 'fifty-four', 'fifty-five',
  'fifty-six', 'fifty-seven', 'fifty-eight', 'fifty-nine',
] as const;

export function formatAnnouncement(time: Date, language: string = 'en'): string {
  if (language.toLowerCase().startsWith('hi')) {
    return formatHindi(time);
  }
  return formatEnglish(time);
}

export function formatEnglish(time: Date): string {
  const hour = time.getHours();
  const minute = time.getMinutes();

  const displayHour = hour % 12;
  const hourWord = ENGLISH_HOUR_WORDS[displayHour];

  if (minute === 0) {
    return `It's ${hourWord} o'clock.`;
  }

  let minuteWord: string;
  if (minute === 15) {
    minuteWord = 'fifteen';
  } else if (minute === 30) {
    minuteWord = 'thirty';
  } else if (minute === 45) {
    minuteWord = 'forty-five';
  } else if (minute < 10) {
    minuteWord = `oh ${NUMBERS_TO_WORDS[minute]}`;
  } else {
    minuteWord = NUMBERS_TO_WORDS[minute];
  }

  return `It's ${hourWord} ${minuteWord}.`;
}

export function formatHindi(time: Date): string {
  const hour = time.getHours();
  const minute = time.getMinutes();

  let period: string;
  if (hour >= 4 && hour < 12) {
    period = 'सुबह के';
  } else if (hour >= 12 && hour < 16) {
    period = 'दोपहर के';
  } else if (hour >= 16 && hour < 20) {
    period = 'शाम के';
  } else {
    period = 'रात के';
  }

  const displayHour = hour % 12;
  const hourWord = HINDI_HOUR_WORDS[displayHour];

  if (minute === 0) {
    return `अभी ${period} ${hourWord} बज रहे हैं।`;
  }
  if (minute === 15) {
    return `अभी ${period} सवा ${hourWord} बजे हैं।`;
  }
  if (minute === 30) {
    let halfWord: string;
    if (displayHour === 1) {
      halfWord = 'डेढ़';
    } else if (displayHour === 2) {
      halfWord = 'ढाई';
    } else {
      halfWord = `साढ़े ${hourWord}`;
    }
    return `अभी ${period} ${halfWord} बजे हैं।`;
  }
  if (minute === 45) {
    const nextHour = (displayHour + 1) % 12;
    const nextHourWord = HINDI_HOUR_WORDS[nextHour];
    return `अभी ${period} पौने ${nextHourWord} बजे हैं।`;
  }

  return `अभी ${period} ${hourWord} बजकर ${minute} मिनट हुए हैं।`;
}
