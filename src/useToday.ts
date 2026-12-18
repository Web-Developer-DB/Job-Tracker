import { useEffect, useState } from 'react';
import { stripTime } from './services/date';

// Auch nach Standby und an Tagen mit Zeitumstellung die lokale Tagesgrenze beachten.
export const useToday = () => {
  const [today, setToday] = useState(() => stripTime(new Date()));
  useEffect(() => {
    let timer: number;
    const refresh = () => {
      const now = new Date();
      const day = stripTime(now);
      setToday((previous) => previous.getTime() === day.getTime() ? previous : day);
      const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      window.clearTimeout(timer);
      timer = window.setTimeout(refresh, tomorrow.getTime() - now.getTime());
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('pageshow', refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, []);
  return today;
};
