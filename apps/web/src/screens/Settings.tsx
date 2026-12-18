import { useSettings, useUpdateSettings } from '../query/settings.js'
import { card, pageTitle, subtle } from '../ui/styles.js'

/**
 * The settings an operator can change while the server runs.
 *
 * The toggle writes immediately rather than behind a Save button: there is one
 * setting, the server answers with what it now believes, and a form that could
 * be left half-submitted is a worse thing to explain than a checkbox that means
 * what it shows.
 */
export const Settings = () => {
  const settings = useSettings()
  const update = useUpdateSettings()

  // What the server last told us, which after a successful write is the write's
  // own response. The checkbox is never driven by local state: a box that moved
  // on click and then failed to save would be showing a setting that is not set.
  const allowUnknown = settings.data?.allowUnknownChargers ?? false

  return (
    <section>
      <h1 className={pageTitle}>Settings</h1>

      <div className={`mt-4 p-4 ${card}`}>
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            className="mt-0.5 size-4"
            checked={allowUnknown}
            disabled={settings.isPending || update.isPending}
            onChange={event => update.mutate({ allowUnknownChargers: event.target.checked })}
          />
          <span>
            <span className="text-sm font-medium">Accept chargers we do not know</span>
            <span className={`mt-1 block ${subtle}`}>
              A charger whose identity has never been created is registered as Pending on its
              first connection instead of being refused. Convenient in a lab, wrong anywhere
              else.
            </span>
          </span>
        </label>

        {settings.isError && (
          <p className="mt-3 text-sm text-red-600">{settings.error.message}</p>
        )}
        {update.isError && <p className="mt-3 text-sm text-red-600">{update.error.message}</p>}
      </div>
    </section>
  )
}
