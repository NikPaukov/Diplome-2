import {
  addToast,
  Avatar,
  Button,
  Input,
  Select,
  SelectItem,
  Switch,
} from "@heroui/react";
import { useTranslation } from "next-i18next";
import { FormEvent, useState } from "react";

import { field, selectField } from "@/components/field";
import { useUser } from "@/context/user";
import DefaultLayout from "@/layouts/default";
import { logout } from "@/lib/auth";
import { withI18n } from "@/lib/i18n";
import { Language, UserDto } from "@/types/api";

export const getStaticProps = withI18n("profile");

export default function ProfilePage() {
  const { t } = useTranslation("profile");
  const { user } = useUser();

  return (
    <DefaultLayout requireUser title={t("title")}>
      {user && <ProfileForm user={user} />}
    </DefaultLayout>
  );
}

function ProfileForm({ user }: { user: UserDto }) {
  const { t } = useTranslation(["profile", "common"]);
  const { update } = useUser();
  const [name, setName] = useState(user.name);
  const [language, setLanguage] = useState<Language>(user.language);
  const [emailNotifications, setEmailNotifications] = useState(
    user.emailNotifications,
  );
  const [saving, setSaving] = useState(false);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await update({ name: name.trim(), language, emailNotifications });
      addToast({ color: "success", title: t("saved") });
    } catch {
      // The API client has already shown the error.
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="surface mx-auto max-w-xl p-5 sm:p-8">
      <form className="flex flex-col gap-5" onSubmit={save}>
        <div className="flex items-center gap-4">
          <Avatar
            className="h-16 w-16 shrink-0 bg-primary font-heading text-xl font-semibold text-primary-foreground"
            name={user.name || user.email}
            src={user.picture}
          />
          <div className="min-w-0">
            <h1 className="truncate text-2xl tracking-[-0.02em]">
              {user.name || user.email}
            </h1>
            <p className="truncate text-default-500">{user.email}</p>
          </div>
        </div>
        <Input
          {...field}
          isRequired
          label={t("name")}
          maxLength={100}
          value={name}
          onValueChange={setName}
        />
        <Select
          {...selectField}
          disallowEmptySelection
          label={t("language")}
          selectedKeys={[language]}
          onSelectionChange={(keys) => setLanguage(keys.currentKey as Language)}
        >
          <SelectItem key="uk">{t("common:languages.uk")}</SelectItem>
          <SelectItem key="en">{t("common:languages.en")}</SelectItem>
        </Select>
        <Switch
          isSelected={emailNotifications}
          onValueChange={setEmailNotifications}
        >
          <div className="flex flex-col">
            <span>{t("notifications")}</span>
            <span className="text-small text-default-500">
              {t("notificationsHint")}
            </span>
          </div>
        </Switch>
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
          <Button color="danger" variant="light" onPress={logout}>
            {t("common:nav.signOut")}
          </Button>
          <Button
            className="font-semibold"
            color="primary"
            isDisabled={!name.trim()}
            isLoading={saving}
            type="submit"
          >
            {t("save")}
          </Button>
        </div>
      </form>
    </div>
  );
}
