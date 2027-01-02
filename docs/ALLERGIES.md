# Recording allergies

From version 3.6.0 on, DentalERP has a place to record a patient's allergies, and shows
them in one line on every page where you treat, plan, prescribe or book. This guide says
where to record them, what the line tells you, and who sees it.

## After the update: ask every patient once

Earlier versions had no field for allergies, and couldn't tell "no allergies" from "nobody
asked". After the update, the line therefore says **Allergies not recorded. Ask the
patient.** for almost everybody. Nothing is broken: the app says that it doesn't know.

Ask each patient at their next visit and record the answer. It takes a few seconds and is
needed once. An allergy that was already in your data is still there and shows in red.

What patients wrote on an intake form is under **Forms** on their page. It isn't taken over
by itself: read it, ask, and record it.

## Where to record them

- **When you register a patient**: Patients → New Patient, in the **Allergies** box.
- **For a patient you already have**: select **Record** in the line, on whichever page you
  are. What you have typed on that page stays.

![The allergies line above a new treatment](images/allergies-treatment.png)

Choose one of the answers and save:

| Answer                                         | Use it when                                                                                                                                                |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Yes, the patient is allergic**               | Write down what to: medicines, dental materials and latex, food and other. If the patient doesn't know, tick **The patient does not know what causes it**. |
| **No known allergies (the patient was asked)** | You asked, and the patient knows of none.                                                                                                                  |
| **Not asked yet**                              | You haven't asked. Leave it like this; don't guess.                                                                                                        |

![Recording an allergy](images/allergies-record.png)

To change an answer later, select **Change** in the line. If somebody else changed it while
your form was open, the app shows you their answer instead of overwriting it.

## What the line tells you

| The line says                                                    | It means                                                      |
| ---------------------------------------------------------------- | ------------------------------------------------------------- |
| **Allergic to: Penicillin (medicine), Latex (material)**, in red | The patient is allergic to this.                              |
| **Allergic, substance not recorded**, in red                     | There is an allergy, but nobody wrote down to what. Ask.      |
| **No known allergies (asked on 5 Jan 2027)**                     | Somebody asked on that day, and the patient knew of none.     |
| **Allergies not recorded. Ask the patient.**, in yellow          | Nobody has recorded an answer. This does **not** mean "none". |

Two more can appear for a moment. **Checking allergies…** means that the answer is on its
way. **Allergies could not be loaded** means that the app couldn't get it: try again, and
don't assume that there are none.

When you choose another patient in a form, the line changes at once.

## Who sees what

| Role                        | Sees                                                     | Can record |
| --------------------------- | -------------------------------------------------------- | ---------- |
| Admin, doctor, receptionist | Allergies, and the whole medical history                 | Yes        |
| Lab technician              | Allergies, and recorded infection risks (hepatitis, HIV) | No         |
| Accountant                  | Neither. There is no line on their pages                 | No         |

![What a lab technician sees on a lab order](images/allergies-lab.png)

## The AI checks

The drug check on a treatment compares a medicine with what is recorded. If something is
missing, it says so, and it is green only when allergies, illnesses and medicines are all
recorded. It helps you think; it doesn't replace asking the patient.

## Illnesses and medicines

There is no page yet to record illnesses, a pregnancy or the medicines a patient takes. The
app says "not recorded" for these, which never means "none". Ask before you treat or
prescribe.
