"use client";

import { useActionState } from "react";
import { saveProfile } from "./actions";

export function ProfileForm({name,email,mobile,saved}:{name:string;email:string;mobile:string;saved:boolean}) {
  const [state,action,pending]=useActionState(saveProfile,{});
  return <form className="account-form" action={action}>
    <div className="account-form-grid">
      <label className="admin-field">Full Name<input name="name" defaultValue={name} autoComplete="name" maxLength={100} required/></label>
      <label className="admin-field">Sign-in Email<input name="email" type="email" defaultValue={email} autoComplete="email" maxLength={254} required/></label>
      <label className="admin-field">Phone Number<input name="mobile" type="tel" defaultValue={mobile} autoComplete="tel" maxLength={25}/></label>
      <label className="admin-field">Current Password<input name="password" type="password" autoComplete="current-password" maxLength={250} required/></label>
    </div>
    <p>Use your updated email the next time you sign in.</p>
    {state.error?<p role="alert">{state.error}</p>:saved&&<p role="status">Profile updated.</p>}
    <div><button className="admin-primary" disabled={pending}>{pending?"Saving…":"Save Profile"}</button></div>
  </form>;
}
