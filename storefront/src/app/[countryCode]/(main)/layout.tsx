import { Metadata } from "next"

import { listCartOptions, retrieveCart } from "@lib/data/cart"
import { retrieveCustomer, getCustomerWishlistItems } from "@lib/data/customer"
import { getBaseURL } from "@lib/util/env"
import { StoreCartShippingOption, StoreRegion } from "@medusajs/types"
import CartMismatchBanner from "@modules/layout/components/cart-mismatch-banner"
import FreeShippingPriceNudge from "@modules/shipping/components/free-shipping-price-nudge"
import { listRegions } from "@lib/data/regions"
import Navbar from "@modules/layout/Navbar"
import Footer from "@modules/layout/Footer"
import { getFooterDownloads } from "@modules/layout/Footer/data"
import Scrollbar from "@modules/layout/scrollbar"
import GlobalLiquidEther from "@modules/layout/components/global-liquid-ether"
import { listNavigationCollections } from "@lib/data/navigation"
import { getMerchantIdentity } from "@lib/data/merchant"
import { getButtons, getPageCopy } from "@lib/data/site-copy"
import { ContactDialogProvider } from "@modules/layout/ContactDialog"
import { CopyProvider } from "@modules/common/components/cms-text/copy-context"
import { ContactEmailsProvider } from "@lib/context/contact-emails"
import { TextsProvider } from "@c3studium/valecms/texts"
import { getTexty } from "@lib/data/texty"
import { texts } from "@lib/texts"
import { CONTACT_EMAILS_BLOCK, contactEmailsFrom } from "@lib/constants/contact"
import EditModeRemount from "@modules/common/components/cms-text/edit-remount"
import AdminBar from "@modules/layout/AdminBar"

export const metadata: Metadata = {
  metadataBase: new URL(getBaseURL()),
}

import ShopBanner from "@modules/layout/components/shop-banner"
import { getShopStatus } from "@lib/data/shop-status"

export default async function PageLayout(props: { children: React.ReactNode }) {
  const customer = await retrieveCustomer()
  const cart = await retrieveCart()
  let shippingOptions: StoreCartShippingOption[] = []
  const regions = await listRegions().then((regions: StoreRegion[]) => regions)

  // Fetch customer wishlist items
  const wishlistItems = await getCustomerWishlistItems()

  const navigationCollections = await listNavigationCollections()

  if (cart) {
    try {
      const { shipping_options } = await listCartOptions()
      shippingOptions = shipping_options
    } catch (e) {
      console.error("Failed to load shipping options for layout:", e)
      shippingOptions = []
    }
  }

  const merchant = await getMerchantIdentity()

  // „Ke stažení" v patičce: PDF platných znění (sloučený registr) + soubory ze Studia.
  const footerDownloads = await getFooterDownloads()

  const shopStatus = await getShopStatus()

  // Tlačítka napříč webem (menu, patička). Sociální sítě už mezi nimi nejsou —
  // ty jsou seznamem v bloku `global.socialni-site`, aby šly přidávat.
  const buttons = await getButtons()

  // Texty patičky a newsletteru + seznam sociálních sítí.
  const globalCopy = await getPageCopy("global")

  /*
   * Texty košíku napříč webem (panel v menu, doprava zdarma, propojení košíku)
   * a hledání v menu. Kontextem, ne propem: panel košíku je v menu na třech
   * místech (počítač, telefon, dolní lišta) a hledání hluboko v menu —
   * viz `CopyProvider`.
   */
  const chromeCopy = {
    "global.kosik": globalCopy["global.kosik"],
    "global.hledani": globalCopy["global.hledani"],
  }

  /*
   * Kontaktní e-maily ze Studia (dotazy × objednávky a zakázky) pro klientské
   * komponenty — úprava objednávky, odstoupení, kontaktní okno, patička.
   * Z téhož čtení bloku `global` jako zbytek layoutu, žádný dotaz navíc.
   */
  const contactEmails = contactEmailsFrom(globalCopy[CONTACT_EMAILS_BLOCK])
  // Texty obchodu z administrace (Právní věci a texty → Texty obchodu)
  // pro klientské komponenty — věty u výrobku, v košíku a v pokladně.
  const texty = await getTexty()

  return (
    <ContactEmailsProvider emails={contactEmails}>
    <TextsProvider texts={texts} saved={texty}>
    <ContactDialogProvider merchant={merchant} copy={globalCopy["global.kontaktni-okno"]}>
      <CopyProvider blocks={chromeCopy}>
        <ShopBanner status={shopStatus} />
        <GlobalLiquidEther />
        <Navbar
          cart={cart}
          regions={regions}
          isLoggedIn={!!customer}
          wishlistItems={wishlistItems}
          navigationCollections={navigationCollections}
          buttons={buttons}
        />
        {customer && cart && (
          <CartMismatchBanner customer={customer} cart={cart} />
        )}

        <Scrollbar />
        {cart && (
          <FreeShippingPriceNudge
            variant="popup"
            cart={cart}
            shippingOptions={shippingOptions}
          />
        )}
        {/* Ve Studiu jednou přemountovat, ať stránky s `loading.tsx` dostanou
            anotace pro klikací úpravy — viz komponentu. Návštěvník nic nepozná. */}
        <EditModeRemount>{props.children}</EditModeRemount>
        <Footer merchant={merchant} copy={globalCopy} downloads={footerDownloads} />
        {/* Lišta cookies je v kořenovém layoutu (app/layout.tsx), jednou pro
            celý web — i pro pokladnu a rychlý nákup. */}
        {/* Renders nothing at all for a normal visitor — see the module. */}
        <AdminBar />
      </CopyProvider>
    </ContactDialogProvider>
    </TextsProvider>
    </ContactEmailsProvider>
  )
}
