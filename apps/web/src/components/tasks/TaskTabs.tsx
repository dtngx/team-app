import { currentWeek } from '@team-app/shared';
import { CalendarDays, History, ListChecks, Table2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { t } from '../../i18n';
import { useDatabase } from '../../lib/database';
import { MyTasks } from './MyTasks';
import { Review } from './Review';
import { WeekPlan } from './WeekPlan';

export const TASK_TAB = 'aufgaben-ansicht';
type Tab = 'mine' | 'plan' | 'all' | 'review';
const TABS: { id: Tab; icon: typeof Table2 }[] = [
  { id: 'mine', icon: ListChecks },
  { id: 'plan', icon: CalendarDays },
  { id: 'all', icon: Table2 },
  { id: 'review', icon: History },
];

const stored = (): Tab => {
  const v = localStorage.getItem(TASK_TAB);
  return v === 'all' || v === 'review' || v === 'plan' ? v : 'mine';
};

/** Aufgaben: Liste (meine bzw. alle nach Priorität), Wochenplan, Tabelle und Rückblick. */
export function TaskTabs({
  id,
  wsId,
  editable,
  children,
}: {
  id: string;
  wsId: string;
  editable: boolean;
  children: ReactNode;
}) {
  const [tab, setTab] = useState<Tab>(stored);
  const [week, setWeek] = useState(currentWeek);
  const { data: d } = useDatabase(tab === 'all' ? null : id);
  const select = (next: Tab) => {
    setTab(next);
    localStorage.setItem(TASK_TAB, next);
  };
  return (
    <>
      <div className="tabs task-tabs" role="tablist">
        {TABS.map(({ id: tabId, icon: Icon }) => (
          <button
            key={tabId}
            role="tab"
            aria-selected={tab === tabId}
            className={`tab${tab === tabId ? ' on' : ''}`}
            onClick={() => select(tabId)}
          >
            <Icon size={14} aria-hidden />
            {t.weeks.tabs[tabId]}
          </button>
        ))}
      </div>
      {tab === 'all' ? (
        children
      ) : !d ? null : tab === 'mine' ? (
        <MyTasks d={d} wsId={wsId} editable={editable} />
      ) : tab === 'plan' ? (
        <WeekPlan d={d} wsId={wsId} editable={editable} week={week} setWeek={setWeek} />
      ) : (
        <Review d={d} wsId={wsId} />
      )}
    </>
  );
}
