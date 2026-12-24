import { platformAuthenticatorIsAvailable } from "@simplewebauthn/browser";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogActions, DialogClose } from "@/components/ui/dialog";
import { deviceName } from "@/routes/settings/device-name";

import { useAuthOptions } from "./microsoft";
import { forgetForOffer, heldForOffer, passkeyAsked, rememberPasskeyAsked } from "./passkey-memory";
import { wayHere } from "./passkey-way";
import { isKnownDevice, passkeyError, passkeysWorkHere, usePasskeyMutations } from "./passkeys";
import { useUser } from "./user-context";

/**
 * "Nächstes Mal mit Face ID anmelden?" (I13): asked once per person and device, right after a
 * sign-in with the password, where the device can check the person itself. One tap makes the
 * passkey; the password typed a moment ago goes along, so it is not asked for again.
 */
export function PasskeyOffer() {
  const { t } = useTranslation();
  const user = useUser();
  const { add } = usePasskeyMutations();
  const [able, setAble] = useState(false);
  // Only a sign-in in this very page leaves a password: a reload never asks.
  const [possible] = useState(() => heldForOffer(user.email) !== null && !passkeyAsked(user.id));
  const options = useAuthOptions(possible);
  const works = passkeysWorkHere(options.data?.passkeyOrigin);
  const settled = !options.isPending;
  const [answered, setAnswered] = useState(false);
  useEffect(() => {
    if (possible && !settled) return;
    // Nothing to offer here: the password is not kept a moment longer.
    if (!possible || !works) {
      forgetForOffer();
      return;
    }
    let gone = false;
    platformAuthenticatorIsAvailable().then(
      (available) => {
        if (gone) return;
        setAble(available);
        if (!available) forgetForOffer();
      },
      () => {
        forgetForOffer();
      },
    );
    return () => {
      gone = true;
    };
  }, [possible, settled, works]);

  const way = wayHere();
  const done = () => {
    rememberPasskeyAsked(user.id);
    forgetForOffer();
    setAnswered(true);
  };
  if (!possible || !works || !able || answered) return null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !add.isPending) done();
      }}
      title={t("passkeys.offer.title", { way: t(`passkeys.way.${way}`) })}
      description={t("passkeys.offer.text")}
      returnFocus={() => document.getElementById("main")}
    >
      <FormError message={add.error ? passkeyError(t, add.error) : null} />
      <p className="text-sm text-muted-foreground">{t("passkeys.offer.later")}</p>
      <DialogActions>
        <DialogClose>{t("passkeys.offer.no")}</DialogClose>
        <Button
          type="button"
          loading={add.isPending}
          onClick={() => {
            const password = heldForOffer(user.email);
            // The page stood open for too long: the settings ask for the password again.
            if (password === null) {
              done();
              return;
            }
            add.mutate(
              { name: deviceName(navigator.userAgent, t("passkeys.title")), password },
              {
                onSuccess: done,
                onError: (error) => {
                  // The device has one from before, e.g. through the cloud: all is well.
                  if (isKnownDevice(error)) done();
                },
              },
            );
          }}
        >
          {t("passkeys.addWith", { way: t(`passkeys.way.${way}`) })}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
