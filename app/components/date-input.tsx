"use client";

import { useEffect, useId, useRef, useState } from "react";
import { displayDate, parseDisplayDate } from "@/lib/date-format";
import { dateToday } from "@/lib/service-workflow";
import { StoreIcon } from "@/app/store-icon";
import "./date-input.css";

type DateInputProps = {
  label: string;
  className?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onDateChange?: (value: string) => void;
  required?: boolean;
  min?: string;
  passiveLabel?: boolean;
};

const monthLabel = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const dateText = (value: string | undefined) => displayDate(value).replaceAll("-", "/");
const enteredDate = (value: string) => parseDisplayDate(value.replaceAll("/", "-"));

function shiftMonth(month: string, step: number) {
  const date = new Date(month + "-01T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth() + step);
  return date.getUTCFullYear() >= 1 && date.getUTCFullYear() <= 9999 ? date.toISOString().slice(0, 7) : month;
}

function validationMessage(display: string, min?: string) {
  const date = enteredDate(display);
  if (display && !date) return "Enter a valid date in DD/MM/YYYY format.";
  if (date && min && date < min) return `Enter a date on or after ${dateText(min)}.`;
  return "";
}

export function DateInput({label,className,name,value,defaultValue,onDateChange,required,min,passiveLabel=false}:DateInputProps) {
  const id = useId();
  const source = value ?? defaultValue;
  const [draft, setDraft] = useState(() => ({ text: dateText(source), source }));
  const [month, setMonth] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const calendar = useRef<HTMLDialogElement>(null);
  if (draft.source !== source) {
    setDraft({ text: enteredDate(draft.text) === source ? draft.text : dateText(source), source });
  }

  const iso = enteredDate(draft.text);
  const error = validationMessage(draft.text, min);
  useEffect(() => { input.current?.setCustomValidity(error); }, [error]);
  useEffect(() => {
    const dialog = calendar.current;
    const anchor = trigger.current;
    if (!month || !dialog || !anchor || dialog.open) return;
    dialog.showModal();
    const button = anchor.getBoundingClientRect();
    const left = Math.max(8, Math.min(button.right - dialog.offsetWidth, window.innerWidth - dialog.offsetWidth - 8));
    const below = window.innerHeight - button.bottom - 8;
    const above = button.top - 8;
    const openBelow = below >= dialog.offsetHeight || below >= above;
    dialog.style.left = `${left}px`;
    dialog.style.top = openBelow ? `${button.bottom + 4}px` : "auto";
    dialog.style.bottom = openBelow ? "auto" : `${window.innerHeight - button.top + 4}px`;
    dialog.style.maxHeight = `${Math.max(0, (openBelow ? below : above) - 4)}px`;
  }, [month]);

  function changeDate(text: string) {
    input.current?.setCustomValidity(validationMessage(text, min));
    setDraft({ text, source });
    onDateChange?.(enteredDate(text));
  }

  const firstDay = month ? new Date(month + "-01T00:00:00Z") : undefined;
  const lastDay = firstDay && new Date(firstDay);
  lastDay?.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
  const previousMonth = month && shiftMonth(month, -1);
  const nextMonth = month && shiftMonth(month, 1);

  return <div className={className ? `date-input-field ${className}` : "date-input-field"}>
    {passiveLabel?<span>{label}</span>:<label htmlFor={id}>{label}</label>}
    <div className="date-input-control">
      <input id={id} aria-label={passiveLabel?label:undefined} ref={input} type="text" required={required} autoComplete="off" placeholder="DD/MM/YYYY"
        maxLength={10} value={draft.text} onChange={(event) => changeDate(event.target.value)} />
      <button ref={trigger} type="button" className="date-input-trigger" aria-label={`Choose ${label} from calendar`}
        aria-haspopup="dialog" aria-expanded={Boolean(month)} onClick={() => {
          const date = iso || dateToday();
          setMonth((min && date < min ? min : date).slice(0, 7));
        }}>
        <StoreIcon name="calendar"/>
      </button>
    </div>
    {name && <input type="hidden" name={name} value={iso} />}
    <dialog ref={calendar} className="date-input-calendar" aria-label={`Calendar for ${label}`} onClose={() => setMonth("")}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
        if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) {
          event.currentTarget.close();
        }
      }}>
      {firstDay && lastDay && <>
        <div className="date-input-month">
          <button type="button" aria-label="Previous month" disabled={previousMonth === month || Boolean(min && previousMonth < min.slice(0, 7))}
            onClick={() => setMonth(previousMonth)}>‹</button>
          <strong aria-live="polite">{monthLabel.format(firstDay)}</strong>
          <button type="button" aria-label="Next month" disabled={nextMonth === month} onClick={() => setMonth(nextMonth)}>›</button>
        </div>
        <div className="date-input-days">
          {weekdays.map((day) => <span key={day}>{day}</span>)}
          {Array.from({ length: firstDay.getUTCDay() }, (_, index) => <span key={`blank-${index}`} aria-hidden="true"/>)}
          {Array.from({ length: lastDay.getUTCDate() }, (_, index) => {
            const day = index + 1;
            const date = `${month}-${String(day).padStart(2, "0")}`;
            return <button key={date} type="button" aria-label={dateText(date)} aria-pressed={iso === date}
              disabled={Boolean(min && date < min)}
              onClick={() => {
                changeDate(dateText(date));
                calendar.current?.close();
              }}>{day}</button>;
          })}
        </div>
      </>}
    </dialog>
  </div>;
}
