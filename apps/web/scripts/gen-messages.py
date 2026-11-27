"""Seeds messages/<locale>/<ns>.json for the shell. Run once; afterwards edit the JSON files directly."""
import json, os

en = {
  "auth": {
    "tagline": "Customer operations, built for the market.",
    "signInTitle": "Sign in", "signIn": "Sign in", "noAccount": "No account?", "signUp": "Create one",
    "signUpTitle": "Create your account", "haveAccount": "Already have an account?", "createAccount": "Create account",
    "name": "Full name", "email": "Email", "password": "Password", "passwordHint": "At least 8 characters.",
    "workspaceName": "Workspace name", "createWorkspaceTitle": "Create a workspace", "createWorkspace": "Create workspace",
    "workspaceUrl": "Workspace URL", "workspaceUrlHint": "Lowercase letters, numbers and dashes.", "signOut": "Sign out"
  },
  "nav": {"home": "Home", "settings": "Settings", "sections": {"objects": "Objects", "workspace": "Workspace"}},
  "shell": {
    "primaryNav": "Primary", "mobileNav": "Main navigation", "workspaces": "Workspaces", "switchWorkspace": "Switch workspace",
    "createWorkspace": "Create workspace", "language": "Language", "signOut": "Sign out", "userMenu": "User menu",
    "search": "Search", "menu": "Menu", "expandSidebar": "Expand sidebar", "collapseSidebar": "Collapse sidebar",
    "theme": {"label": "Theme", "light": "Light", "dark": "Dark", "system": "System"},
    "commandMenu": {"title": "Command menu", "placeholder": "Type a command or search...", "empty": "No matching commands", "backToCommands": "Back to commands"},
    "shortcuts": {
      "title": "Keyboard shortcuts", "then": "then",
      "scope": {"global": "Everywhere", "record": "On a record", "selection": "With rows selected"},
      "openCommandMenu": "Open command menu", "showHelp": "Show keyboard shortcuts", "toggleSidebar": "Toggle sidebar"
    },
    "commands": {
      "goTo": "Go to {name}", "groupNavigate": "Navigate", "groupGeneral": "General", "themeLight": "Theme: light",
      "themeDark": "Theme: dark", "themeSystem": "Theme: follow system", "shortcuts": "Keyboard shortcuts", "signOut": "Sign out"
    }
  },
  "objects": {
    "breadcrumb": "Breadcrumb", "newRecord": "New", "loadError": "Could not load records", "unknownObject": "No object called \"{object}\"",
    "empty": "No {object} yet", "emptyHint": "Records you create will show up here.", "fields": "Fields", "edit": "Edit"
  },
  "home": {
    "title": "Home", "greeting": "Welcome back, {name}", "greetingAnon": "Welcome back",
    "hint": "Jump anywhere with the command menu: search, navigate, or run an action.", "openMenu": "Open command menu"
  },
  "preferences": {
    "title": "Preferences", "language": "Language", "theme": "Theme", "themes": {"light": "Light", "dark": "Dark", "system": "System"},
    "timeZone": "Time zone", "weekStart": "First day of week", "monday": "Monday", "sunday": "Sunday", "saturday": "Saturday", "preview": "Preview"
  }
}

fr = {
  "auth": {
    "tagline": "Les opérations clients, pensées pour le marché.", "signInTitle": "Connexion", "signIn": "Se connecter",
    "noAccount": "Pas de compte ?", "signUp": "En créer un", "signUpTitle": "Créez votre compte", "haveAccount": "Déjà un compte ?",
    "createAccount": "Créer le compte", "name": "Nom complet", "email": "E-mail", "password": "Mot de passe",
    "passwordHint": "Au moins 8 caractères.", "workspaceName": "Nom de l'espace de travail",
    "createWorkspaceTitle": "Créer un espace de travail", "createWorkspace": "Créer l'espace", "workspaceUrl": "URL de l'espace",
    "signOut": "Se déconnecter"
  },
  "nav": {"home": "Accueil", "settings": "Paramètres", "sections": {"objects": "Objets", "workspace": "Espace de travail"}},
  "shell": {
    "workspaces": "Espaces de travail", "switchWorkspace": "Changer d'espace", "language": "Langue", "signOut": "Se déconnecter",
    "search": "Rechercher", "menu": "Menu", "expandSidebar": "Développer la barre latérale", "collapseSidebar": "Réduire la barre latérale",
    "theme": {"label": "Thème", "light": "Clair", "dark": "Sombre", "system": "Système"},
    "commandMenu": {"title": "Menu de commandes", "placeholder": "Tapez une commande ou cherchez...", "empty": "Aucune commande trouvée"},
    "shortcuts": {"title": "Raccourcis clavier", "then": "puis", "scope": {"global": "Partout", "record": "Sur une fiche", "selection": "Avec lignes sélectionnées"}},
    "commands": {"goTo": "Aller à {name}", "groupNavigate": "Navigation", "groupGeneral": "Général", "signOut": "Se déconnecter"}
  },
  "home": {"title": "Accueil", "greeting": "Bon retour, {name}", "greetingAnon": "Bon retour"},
  "preferences": {"title": "Préférences", "language": "Langue", "theme": "Thème", "timeZone": "Fuseau horaire", "weekStart": "Premier jour de la semaine", "monday": "Lundi", "sunday": "Dimanche", "saturday": "Samedi"}
}

pcm = {
  "auth": {
    "tagline": "Customer work, wey dem build for market.", "signInTitle": "Enter", "signIn": "Enter", "noAccount": "You no get account?",
    "signUp": "Open one", "signUpTitle": "Open your account", "createAccount": "Open account", "email": "Email", "password": "Password", "signOut": "Comot"
  },
  "nav": {"home": "Home", "settings": "Settings"},
  "shell": {
    "search": "Find", "menu": "Menu", "signOut": "Comot", "language": "Language",
    "commandMenu": {"title": "Command menu", "placeholder": "Type wetin you wan do or find...", "empty": "Nothing match"},
    "shortcuts": {"title": "Keyboard shortcut dem"}, "commands": {"goTo": "Go {name}", "signOut": "Comot"}
  },
  "home": {"title": "Home", "greeting": "Welcome back, {name}", "greetingAnon": "Welcome back"}
}

for loc, data in (("en", en), ("fr", fr), ("pcm", pcm)):
    os.makedirs(f"messages/{loc}", exist_ok=True)
    for ns, body in data.items():
        with open(f"messages/{loc}/{ns}.json", "w", encoding="utf-8", newline="\n") as f:
            json.dump(body, f, ensure_ascii=False, indent=2)
            f.write("\n")
