import { useState } from "react";
import { Link } from "react-router-dom";
import { SyncStatusBanner } from "@/components/SyncStatusBanner";
import { MediaRefreshBanner } from "@/components/MediaRefreshBanner";
import { Loader2, User, Settings as SettingsIcon, Shield, FileOutput, Tags, Building2, Activity, LayoutGrid, Palette } from "lucide-react";
import { cn } from "@/lib/utils";
import { hubPath } from "@/lib/clientHub";
import { useRolePrefix } from "@/hooks/useRolePath";
import { useClientSelection } from "@/contexts/ClientSelectionContext";

// Profile / User sections
import { ProfileInfoSection } from "@/components/user-settings/ProfileInfoSection";
import { ClickUpConnectionSection } from "@/components/user-settings/ClickUpConnectionSection";
import { ChangePasswordSection } from "@/components/user-settings/ChangePasswordSection";
import { MetaConnectionSection } from "@/components/user-settings/MetaConnectionSection";
import { AdAccountsSection } from "@/components/user-settings/AdAccountsSection";
import { UserManagementSection } from "@/components/user-settings/UserManagementSection";
import { AddAccountModal } from "@/components/user-settings/AddAccountModal";
import { CreateUserModal } from "@/components/user-settings/CreateUserModal";
import { ConfirmDeleteDialog } from "@/components/user-settings/ConfirmDeleteDialog";

// Account settings sections
import { AccountOverviewSection } from "@/components/settings/AccountOverviewSection";
import { AccountScopeHeader } from "@/components/settings/AccountScopeHeader";
import { SyncSettingsSection } from "@/components/settings/SyncSettingsSection";
import { SyncScheduleSection } from "@/components/settings/SyncScheduleSection";
import { SyncHistorySection } from "@/components/settings/SyncHistorySection";
import { RenameAccountModal } from "@/components/settings/RenameAccountModal";
import { CsvUploadModal } from "@/components/settings/CsvUploadModal";
import { DataHealthSection } from "@/components/settings/DataHealthSection";
import { SpendDiagnosticSection } from "@/components/settings/SpendDiagnosticSection";
import { DataExportSection } from "@/components/settings/DataExportSection";
import { NamingConventionSection } from "@/components/settings/NamingConventionSection";
import { ApiKeysSection } from "@/components/settings/ApiKeysSection";
import { SystemHealthSection } from "@/components/settings/SystemHealthSection";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { useUserSettingsPageState } from "@/hooks/useUserSettingsPageState";
import { useSettingsPageState } from "@/hooks/useSettingsPageState";
import { useIsSyncing } from "@/hooks/useIsSyncing";
import { useAuth } from "@/contexts/AuthContext";
import { useClientPreview } from "@/hooks/useClientPreviewMode";
import { BrandKitSettings } from "@/features/ad-studio/BrandKitSettings";

type Tab = "profile" | "account" | "brand" | "naming" | "taxonomy" | "export" | "admin" | "health";

const SettingsPage = () => {
  const userState = useUserSettingsPageState();
  const accountState = useSettingsPageState();
  const isSyncing = useIsSyncing();
  const { user, isBuilder: realBuilder, isEmployee: realEmployee, isClient: realClient } = useAuth();
  const { isClientPreview, isEmployeePreview } = useClientPreview();
  const prefix = useRolePrefix();
  const { clients, selectedSlug, selectedClient, setSelectedSlug, linkedAccounts } = useClientSelection();

  // Derive effective role flags accounting for preview mode
  const effectiveIsClient = realClient || isClientPreview;
  const effectiveIsEmployee = (realEmployee || isEmployeePreview) && !isClientPreview;
  const effectiveIsBuilder = realBuilder && !isClientPreview && !isEmployeePreview;

  const [activeTab, setActiveTab] = useState<Tab>("profile");

  // Build tabs based on effective role
  const tabs: { key: Tab; label: string; icon: React.ReactNode }[] = [
    { key: "profile", label: "Profile", icon: <User className="h-3.5 w-3.5" /> },
  ];

  if (effectiveIsBuilder || effectiveIsEmployee) {
    tabs.push({ key: "account", label: "Account", icon: <SettingsIcon className="h-3.5 w-3.5" /> });
    // Ad Studio brand kit (US-007): staff only; effectiveIsEmployee is false in client preview.
    tabs.push({ key: "brand", label: "Brand", icon: <Palette className="h-3.5 w-3.5" /> });
  }
  if (effectiveIsBuilder) {
    tabs.push({ key: "naming", label: "Naming", icon: <Tags className="h-3.5 w-3.5" /> });
    tabs.push({ key: "taxonomy", label: "Taxonomy", icon: <LayoutGrid className="h-3.5 w-3.5" /> });
  }
  if (effectiveIsBuilder || effectiveIsEmployee) {
    tabs.push({ key: "export", label: "Export", icon: <FileOutput className="h-3.5 w-3.5" /> });
  }
  if (effectiveIsBuilder) {
    tabs.push({ key: "admin", label: "Admin", icon: <Shield className="h-3.5 w-3.5" /> });
    tabs.push({ key: "health" as Tab, label: "Health", icon: <Activity className="h-3.5 w-3.5" /> });
  }


  // Reset active tab if it's not available for the current effective role
  const validKeys = tabs.map(t => t.key);
  const safeActiveTab = validKeys.includes(activeTab) ? activeTab : "profile";

  if (userState.loadingProfile) {
    return (
      <>
        <div className="flex items-center justify-center py-20">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      </>
    );
  }

  return (
    <>
      <div className="flex items-start justify-between mb-6">
        <div>
          <h1 className="font-heading text-[32px] text-forest">Settings</h1>
          <p className="font-body text-[13px] text-slate font-light mt-1">
            {effectiveIsClient
              ? "Manage your profile and security."
              : "Manage your profile, account configuration, and admin preferences."}
          </p>
        </div>
      </div>

      {!effectiveIsClient && <SyncStatusBanner />}
      {!effectiveIsClient && <MediaRefreshBanner />}

      {/* Tab bar - only show if multiple tabs */}
      {tabs.length > 1 && (
        <div className="flex gap-1 mb-6 border-b border-border-light overflow-x-auto">
          {tabs.map((t) => (
            <button
              key={t.key}
              onClick={() => setActiveTab(t.key)}
              className={cn(
                "flex items-center gap-1.5 font-body text-[13px] font-medium px-4 py-2.5 border-b-2 transition-colors -mb-px whitespace-nowrap",
                safeActiveTab === t.key
                  ? "border-verdant text-forest"
                  : "border-transparent text-muted-foreground hover:text-foreground hover:border-border-light",
              )}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>
      )}

      {/* Profile Tab */}
      {safeActiveTab === "profile" && (
        <div className="max-w-2xl space-y-8">
          <ProfileInfoSection
            email={userState.email}
            displayName={userState.displayName}
            setDisplayName={userState.setDisplayName}
            role={userState.role}
            savingProfile={userState.savingProfile}
            onSave={userState.handleSaveProfile}
          />
          <ChangePasswordSection
            newPassword={userState.newPassword}
            setNewPassword={userState.setNewPassword}
            confirmPassword={userState.confirmPassword}
            setConfirmPassword={userState.setConfirmPassword}
            savingPassword={userState.savingPassword}
            onChangePassword={userState.handleChangePassword}
          />
          {user && !user.is_anonymous && !isClientPreview && !isEmployeePreview && (
            <ClickUpConnectionSection key={user.id} userId={user.id} />
          )}
          {effectiveIsBuilder && <AgencyHomeToggle />}
        </div>
      )}

      {/* Brand Tab: the client's Ad Studio brand kit (staff only, never in client preview) */}
      {safeActiveTab === "brand" && (effectiveIsBuilder || effectiveIsEmployee) && !effectiveIsClient && (
        <div className="space-y-6" data-testid="settings-brand-tab">
          <div className="glass-panel flex flex-wrap items-center gap-3 p-4">
            <label htmlFor="brand-account" className="font-body text-[13px] text-slate">Client ad account</label>
            <select
              id="brand-account"
              data-testid="brand-account-select"
              className="h-9 rounded-full border bg-background px-3 text-[13px]"
              value={accountState.account?.id ?? ""}
              onChange={(e) => accountState.setSelectedAccountId(e.target.value || null)}
            >
              <option value="">Pick an account</option>
              {accountState.accounts.map((acc: { id: string; name: string }) => (
                <option key={acc.id} value={acc.id}>{acc.name}</option>
              ))}
            </select>
          </div>
          {accountState.account ? (
            <BrandKitSettings key={accountState.account.id} accountId={accountState.account.id} accountName={accountState.account.name} />
          ) : (
            <p className="font-body text-[13px] text-slate">Pick a client's ad account to see and edit its brand kit.</p>
          )}
        </div>
      )}

      {/* Account Tab */}
      {safeActiveTab === "account" && (effectiveIsBuilder || effectiveIsEmployee) && (
        <div className="max-w-2xl space-y-8">
          {!accountState.account ? (
            <>
              {accountState.accounts.length > 0 ? (
                <>
                  <div className="glass-panel p-6 space-y-4">
                    <p className="font-body text-[13px] text-slate mb-3">Select an account to configure its settings:</p>
                    <div className="space-y-2">
                      {accountState.accounts.map((acc: any) => (
                        <button key={acc.id} onClick={() => accountState.setSelectedAccountId(acc.id)}
                          className="w-full flex items-center justify-between p-3 rounded-md border border-border hover:bg-accent transition-colors text-left">
                          <div>
                            <div className="font-body text-[14px] font-medium text-charcoal">{acc.name}</div>
                            <div className="font-data text-[12px] text-sage">{acc.creative_count} creatives</div>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                  {effectiveIsBuilder && (
                    <div className="max-w-4xl space-y-8">
                      <SpendDiagnosticSection />
                      <DataHealthSection />
                    </div>
                  )}
                </>
              ) : (
                <div className="glass-panel p-8 flex flex-col items-center justify-center text-center">
                  <p className="font-body text-[13px] text-slate">Add ad accounts in the Admin tab to get started.</p>
                </div>
              )}
            </>
          ) : (
            <>
              <AccountScopeHeader
                accountName={accountState.account.name}
                accountId={accountState.account.id}
                clientName={selectedClient && linkedAccounts.some((a) => a.id === accountState.account!.id) ? selectedClient.name : null}
                clients={clients}
                selectedSlug={selectedSlug}
                onPickClient={setSelectedSlug}
                linkedAccounts={linkedAccounts}
                onPickAccount={accountState.setSelectedAccountId}
              />
              {/* Employees get the Campaign Objective and the thresholds below it. The overview (rename,
                  active switch, sync, CSV upload, media refresh) and the sync log stay with builders. */}
              {effectiveIsBuilder && (
                <AccountOverviewSection
                  account={accountState.account}
                  onRename={() => accountState.setRenamingAccount({ id: accountState.account!.id, name: accountState.account!.name })}
                  onSync={() => accountState.sync.mutate({ account_id: accountState.account!.id })}
                  syncPending={accountState.sync.isPending || isSyncing}
                  onUploadCsv={() => { accountState.setShowCsvModal(accountState.account!.id); accountState.setCsvPreview([]); accountState.setCsvMappings([]); }}
                  onToggle={(checked) => accountState.toggleAccount.mutate({ id: accountState.account!.id, is_active: checked })}
                  onRefreshMedia={() => accountState.refreshMedia.mutate({ account_id: accountState.account!.id })}
                  refreshMediaPending={accountState.refreshMedia.isPending}
                />
              )}
              <div className="glass-panel p-6 space-y-4">
                <div>
                  <h3 className="font-heading text-[16px] text-forest">Campaign Objective</h3>
                  <p className="font-body text-[12px] text-slate mt-1">Controls which outcome metrics are shown for this account's creatives.</p>
                </div>
                <div className="flex items-center gap-4">
                  <Select
                    value={accountState.account!.optimization_goal ?? "PURCHASE"}
                    onValueChange={(val) =>
                      accountState.updateAccountSettings.mutate({ id: accountState.account!.id, optimization_goal: val })
                    }
                  >
                    <SelectTrigger className="w-64">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="PURCHASE">Purchases (default)</SelectItem>
                      <SelectItem value="SESSION_CONVERSION">Sessions Converted</SelectItem>
                    </SelectContent>
                  </Select>
                  <span className="font-body text-[12px] text-slate">
                    {(accountState.account!.optimization_goal ?? "PURCHASE") === "SESSION_CONVERSION"
                      ? "Shows Sessions Converted + Cost per Session"
                      : "Shows ROAS, CPA, and Purchases"}
                  </span>
                </div>
              </div>
              <SyncSettingsSection
                dateRange={accountState.dateRange} setDateRange={accountState.setDateRange}
                roasThreshold={accountState.roasThreshold} setRoasThreshold={accountState.setRoasThreshold}
                spendThreshold={accountState.spendThreshold} setSpendThreshold={accountState.setSpendThreshold}
                winnerKpi={accountState.winnerKpi} setWinnerKpi={accountState.setWinnerKpi}
                winnerKpiDirection={accountState.winnerKpiDirection} setWinnerKpiDirection={accountState.setWinnerKpiDirection}
                winnerKpiThreshold={accountState.winnerKpiThreshold} setWinnerKpiThreshold={accountState.setWinnerKpiThreshold}
                killScaleKpi={accountState.killScaleKpi} setKillScaleKpi={accountState.setKillScaleKpi}
                killScaleKpiDirection={accountState.killScaleKpiDirection} setKillScaleKpiDirection={accountState.setKillScaleKpiDirection}
                scaleThreshold={accountState.scaleThreshold} setScaleThreshold={accountState.setScaleThreshold}
                killThreshold={accountState.killThreshold} setKillThreshold={accountState.setKillThreshold}
                syncCooldownMinutes={accountState.syncCooldownMinutes} setSyncCooldownMinutes={accountState.setSyncCooldownMinutes}
                onSaveCooldown={accountState.handleSaveCooldown} cooldownLoaded={accountState.cooldownLoaded}
                onSave={accountState.handleSave} onApplyToAll={accountState.handleApplyToAll}
                saving={accountState.updateAccountSettings.isPending} showApplyAll={accountState.accounts.length > 1}
                employeeView={!effectiveIsBuilder}
                targetRoas={accountState.targetRoas} setTargetRoas={accountState.setTargetRoas}
                targetCpa={accountState.targetCpa} setTargetCpa={accountState.setTargetCpa}
                targetMonthlySpend={accountState.targetMonthlySpend} setTargetMonthlySpend={accountState.setTargetMonthlySpend}
              />
              {effectiveIsBuilder && <SyncHistorySection accountId={accountState.account.id} />}
            </>
          )}
        </div>
      )}

      {/* Naming Tab */}
      {safeActiveTab === "naming" && effectiveIsBuilder && (
        <NamingConventionSection />
      )}

      {/* Taxonomy moved to the client hub (the themes and personas belong to one client). This tab
          stays as a pointer so old habits and bookmarks still land somewhere useful. */}
      {safeActiveTab === "taxonomy" && effectiveIsBuilder && (
        <div className="max-w-2xl glass-panel space-y-3 p-6" data-testid="settings-taxonomy-moved">
          <h2 className="font-heading text-[20px] text-forest">Taxonomy now lives with each client</h2>
          <p className="font-body text-[13px] text-slate">
            Themes and personas are set per client. Open a client and choose its Taxonomy tab.
          </p>
          <div className="flex flex-wrap gap-3">
            {selectedSlug && (
              <Link
                to={`${prefix}${hubPath(selectedSlug, "taxonomy")}`}
                className="font-body text-[13px] font-medium text-verdant underline underline-offset-2"
                data-testid="settings-taxonomy-link"
              >
                Open taxonomy for {selectedClient?.name ?? selectedSlug}
              </Link>
            )}
            <Link to={`${prefix}/clients`} className="font-body text-[13px] text-slate underline underline-offset-2">
              Go to Clients
            </Link>
          </div>
        </div>
      )}

      {/* Export Tab */}
      {safeActiveTab === "export" && (
        <div className="max-w-3xl">
          <DataExportSection />
        </div>
      )}

      {/* Admin Tab */}
      {safeActiveTab === "admin" && effectiveIsBuilder && (
        <div className="max-w-2xl space-y-8">
          <MetaConnectionSection metaStatus={userState.metaStatus} metaUser={userState.metaUser} onTestConnection={userState.handleTestConnection} onSaveToken={userState.handleSaveToken} isSavingToken={userState.isSavingToken} />
          <AdAccountsSection
            accounts={userState.accounts}
            syncPending={userState.sync.isPending || isSyncing}
            onSyncAll={() => userState.sync.mutate({ account_id: "all" })}
            onRefreshAllMedia={() => userState.refreshMedia.mutate(undefined)}
            refreshAllMediaPending={userState.refreshMedia.isPending}
            onOpenAddModal={userState.handleOpenAddModal}
            onRename={userState.setRenamingAccount}
            onDelete={userState.setShowDeleteConfirm}
          />
          <UserManagementSection
            users={userState.users}
            accounts={userState.accounts}
            onCreateUser={() => userState.setShowCreateUser(true)}
            onDeleteUser={userState.setShowDeleteUserConfirm}
            onUpdateRole={(userId, role) => userState.updateUser.mutate({ userId, role })}
          />
          <SyncScheduleSection
            accounts={accountState.accounts}
            onSyncAll={() => { accountState.accounts.forEach((acc: any) => { accountState.sync.mutate({ account_id: acc.id }); }); }}
            onSyncAccount={(accountId) => { accountState.sync.mutate({ account_id: accountId }); }}
            isSyncing={accountState.sync.isPending || isSyncing}
          />
          <SyncHistorySection />
          <div className="border-t border-border pt-8">
            <ApiKeysSection />
          </div>
        </div>
      )}

      {/* Health Tab */}
      {safeActiveTab === "health" && effectiveIsBuilder && (
        <div className="max-w-3xl space-y-8">
          <SystemHealthSection />
        </div>
      )}

      {/* Modals from account settings */}
      <RenameAccountModal
        account={accountState.renamingAccount}
        onClose={() => accountState.setRenamingAccount(null)}
        onRename={(params) => accountState.renameAccount.mutate(params)}
        onChange={accountState.setRenamingAccount}
        isPending={accountState.renameAccount.isPending}
      />
      <CsvUploadModal
        open={!!accountState.showCsvModal}
        onClose={() => { accountState.setShowCsvModal(null); accountState.setCsvPreview([]); accountState.setCsvMappings([]); }}
        csvPreview={accountState.csvPreview}
        csvMappings={accountState.csvMappings}
        onFileChange={accountState.handleCsvUpload}
        onConfirm={accountState.handleConfirmCsvUpload}
        isPending={accountState.uploadMappings.isPending}
      />

      {/* Modals from admin/user settings */}
      <AddAccountModal
        open={userState.showAddModal} onOpenChange={userState.setShowAddModal}
        loading={userState.loadingAccounts} availableAccounts={userState.availableAccounts}
        existingIds={userState.existingIds} onAdd={userState.handleAddAccount} addPending={userState.addAccount.isPending}
      />
      <RenameAccountModal
        account={userState.renamingAccount} onClose={() => userState.setRenamingAccount(null)}
        onRename={(params) => userState.renameAccount.mutate(params, { onSuccess: () => userState.setRenamingAccount(null) })}
        onChange={userState.setRenamingAccount} isPending={userState.renameAccount.isPending}
      />
      <ConfirmDeleteDialog
        open={!!userState.showDeleteConfirm} onOpenChange={() => userState.setShowDeleteConfirm(null)}
        title="Remove Account"
        description="This will remove the account and all its creatives and name mappings. This action cannot be undone."
        actionLabel="Remove Account"
        onConfirm={() => { if (userState.showDeleteConfirm) userState.deleteAccount.mutate(userState.showDeleteConfirm); userState.setShowDeleteConfirm(null); }}
      />
      <CreateUserModal
        open={userState.showCreateUser} onOpenChange={userState.setShowCreateUser}
        email={userState.newUserEmail} setEmail={userState.setNewUserEmail}
        password={userState.newUserPassword} setPassword={userState.setNewUserPassword}
        name={userState.newUserName} setName={userState.setNewUserName}
        role={userState.newUserRole} setRole={userState.setNewUserRole}
        accountIds={userState.newUserAccountIds} setAccountIds={userState.setNewUserAccountIds}
        accounts={userState.accounts} onSubmit={userState.handleCreateUser} isPending={userState.createUser.isPending}
      />
      <ConfirmDeleteDialog
        open={!!userState.showDeleteUserConfirm} onOpenChange={() => userState.setShowDeleteUserConfirm(null)}
        title="Delete User"
        description="This will permanently delete this user account. This action cannot be undone."
        actionLabel="Delete User"
        onConfirm={() => { if (userState.showDeleteUserConfirm) userState.deleteUser.mutate(userState.showDeleteUserConfirm); userState.setShowDeleteUserConfirm(null); }}
      />
    </>
  );
};

function AgencyHomeToggle() {
  const [enabled, setEnabled] = useState(() => localStorage.getItem("verdanote_agency_default_home") === "true");

  const toggle = () => {
    const next = !enabled;
    setEnabled(next);
    localStorage.setItem("verdanote_agency_default_home", String(next));
  };

  return (
    <div className="border-t border-border pt-8">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Building2 className="h-4 w-4 text-muted-foreground" />
          <div>
            <p className="font-body text-[14px] font-medium text-foreground">Agency Dashboard as Home</p>
            <p className="font-body text-[12px] text-muted-foreground">Use the agency view as your default landing page</p>
          </div>
        </div>
        <button
          onClick={toggle}
          className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${enabled ? "bg-primary" : "bg-muted"}`}
        >
          <span className={`inline-block h-4 w-4 rounded-full bg-card shadow transition-transform ${enabled ? "translate-x-6" : "translate-x-1"}`} />
        </button>
      </div>
    </div>
  );
}

export default SettingsPage;
