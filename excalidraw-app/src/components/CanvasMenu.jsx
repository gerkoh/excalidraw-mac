import { MainMenu } from "@excalidraw/excalidraw";

const Icon = ({ children }) => (
  <svg
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.25"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);

// The ☰ menu: Excalidraw's own, with the slides on top. Giving Excalidraw a menu replaces its
// whole default one, so the rest is listed here in the same order.
export default function CanvasMenu({ slidesShown, onToggleSlides, onPresent }) {
  const { DefaultItems, Group, Item, Separator } = MainMenu;
  return (
    <MainMenu>
      <Item
        icon={
          <Icon>
            <rect x="2.5" y="3.5" width="15" height="13" rx="2" />
            <path d="M8 3.5v13M4.75 7h1M4.75 10h1M4.75 13h1" />
          </Icon>
        }
        shortcut="Ctrl+Cmd+S"
        onSelect={onToggleSlides}
      >
        {slidesShown ? "Hide Slides" : "Show Slides"}
      </Item>
      <Item
        icon={
          <Icon>
            <path d="M6 4v12l10-6z" />
          </Icon>
        }
        shortcut="Cmd+Option+P"
        onSelect={onPresent}
      >
        Present Slides
      </Item>
      <Separator />
      <DefaultItems.SaveAsImage />
      <DefaultItems.SearchMenu />
      <DefaultItems.Help />
      <DefaultItems.ClearCanvas />
      <Separator />
      <Group title="Excalidraw links">
        <DefaultItems.Socials />
      </Group>
      <Separator />
      <DefaultItems.ToggleTheme />
      <DefaultItems.ChangeCanvasBackground />
    </MainMenu>
  );
}
