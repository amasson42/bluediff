# Creates the test users, with tokens for the seed script. Run by run.sh.
# GitLab from 17 on groups users in organizations. All of them must be in the same one.
organization = Organizations::Organization.first if defined?(Organizations::Organization)
%w[alice bob].each do |name|
  user = User.new(username: name, name: name.capitalize, email: "#{name}@example.com", password: "only-for-tests-1", password_confirmation: "only-for-tests-1")
  user.assign_personal_namespace(organization) if user.respond_to?(:assign_personal_namespace)
  user.organization_id = organization.id if user.has_attribute?(:organization_id)
  user.skip_confirmation!
  user.save!(validate: false)
  if user.respond_to?(:organization_users) && user.organization_users.reload.empty?
    user.organization_users.create!(organization: organization, access_level: :default)
  end
  token = user.personal_access_tokens.build(name: "tests", scopes: ["api"], expires_at: 30.days.from_now)
  token.organization_id ||= organization.id if token.has_attribute?(:organization_id)
  token.set_token("only-for-tests-#{name}")
  token.save!
end
puts "users: ready"
