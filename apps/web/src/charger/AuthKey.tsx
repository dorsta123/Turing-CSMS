import { Credentials } from '../chargers/Credentials.js'
import { useReissueAuthKey } from '../query/chargers.js'
import { buttonQuiet, card, fieldLabel, subtle } from '../ui/styles.js'

/**
 * Give this charger a new key.
 *
 * The old key stops working the moment the new one is issued, and the charger
 * does not know yet — so this is an action that takes a charger offline until
 * someone types the new key into it. The warning says so before the click, not
 * after.
 */
export const AuthKey = ({ identity }: { identity: string }) => {
  const reissue = useReissueAuthKey()

  return (
    <section aria-label="Authentication">
      <h2 className={fieldLabel}>Authentication</h2>

      {reissue.data == null ? (
        <div className={`mt-2 p-4 ${card}`}>
          <p className={subtle}>
            Only a hash of the key is stored, so a lost key cannot be looked up — it can only be
            replaced. The old one stops working immediately, and this charger will not reconnect
            until the new key is entered into it.
          </p>
          <button
            type="button"
            className={`mt-3 ${buttonQuiet}`}
            disabled={reissue.isPending}
            onClick={() => reissue.mutate(identity)}
          >
            {reissue.isPending ? 'Issuing…' : 'Issue a new key'}
          </button>
          {reissue.isError && <p className="mt-3 text-sm text-red-600">{reissue.error.message}</p>}
        </div>
      ) : (
        <div className="mt-2">
          <Credentials credentials={reissue.data} />
        </div>
      )}
    </section>
  )
}
