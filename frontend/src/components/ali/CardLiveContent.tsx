import React, { useEffect, useState } from 'react';
import { fetchOpenHouse, fetchStories, type CardOpenHouse, type CardStory } from '../../services/aliCardApi';
import { useTap } from './cardTaps';

/**
 * The two pieces of Ali's card that read live data (SC2.1a), each loaded when its panel opens so the first screen never
 * waits on them. Both fail quietly: no date line, no list, and the panel's own actions still work.
 */
export function OpenHouseLine(): React.ReactElement | null {
  const [event, setEvent] = useState<CardOpenHouse | null>(null);
  useEffect(() => {
    let live = true;
    fetchOpenHouse().then((e) => { if (live) setEvent(e); }, () => { /* no date line: the panel's own link still works */ });
    return () => { live = false; };
  }, []);
  if (!event) return null;
  const parts = [event.date_label, event.time_label, event.format_label].filter(Boolean);
  return <p className="ac-date"><i className="ri-calendar-event-line" aria-hidden="true" />Next Open House: {parts.join(' · ')}</p>;
}

export function StoryList(): React.ReactElement | null {
  const tap = useTap();
  const [stories, setStories] = useState<CardStory[]>([]);
  useEffect(() => {
    let live = true;
    fetchStories().then((s) => { if (live) setStories(s); }, () => { /* no list: "Browse all stories" still works */ });
    return () => { live = false; };
  }, []);
  if (stories.length === 0) return null;
  return (
    <ul className="ac-stories" aria-label="Recent stories">
      {stories.map((s) => (
        <li key={s.slug}>
          <a href={s.url} target="_blank" rel="noopener noreferrer" onClick={() => tap('story_open', s.slug)}>
            <b>{s.title}</b>
            {s.organization_label && <span>{s.organization_label}</span>}
            {s.standfirst && <em>{s.standfirst}</em>}
          </a>
        </li>
      ))}
    </ul>
  );
}
