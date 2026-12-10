"use client";

import { useState } from "react";

export function PasswordField({ setup = false }: { setup?: boolean }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="admin-field">
      <label htmlFor="admin-password">Password</label>
      <div className="admin-password">
        <input id="admin-password" name="password" type={visible ? "text" : "password"} autoComplete={setup ? "new-password" : "current-password"} required minLength={setup ? 12 : undefined} maxLength={128} />
        <button type="button" aria-controls="admin-password" onClick={() => setVisible(!visible)}>
          {visible ? "Hide" : "Show"} password
        </button>
      </div>
    </div>
  );
}
